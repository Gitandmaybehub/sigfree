// SigFree add-on, runs on Gmail, Outlook on the web and iCloud Mail.
// Watches the page, finds each new email body, and adds the right SigFree signature once.
// Same idea Email Signature Rescue uses, plus iCloud.com, which can only save a plain text signature.
(() => {
  if (window.__sigfree) return
  window.__sigfree = true

  const MARK = 'data-sigfree-signature'
  const DONE = 'data-sigfree-done'
  const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i

  // Which mail site this is. Stand-in test pages on 127.0.0.1 may say it with ?site=, never real hosts.
  function siteKind() {
    const host = location.hostname
    if (host === 'mail.google.com') return 'gmail'
    if (/^outlook\.(live\.com|office\.com|office365\.com|cloud\.microsoft)$/.test(host)) return 'outlook'
    // The extension has access to iCloud frames, not permission to write into Notes, Contacts, or other apps.
    const mailLocation = loc => /(^|[.-])mail[.-]/i.test(loc.hostname) || /(?:^|[/#])mail(?:[/#?]|$)/i.test(loc.pathname + loc.hash)
    const inCloud = h => h === 'icloud.com' || h.endsWith('.icloud.com')
    if (inCloud(host)) {
      if (mailLocation(location)) return 'icloud'
      try { if (inCloud(top.location.hostname) && mailLocation(top.location)) return 'icloud' } catch { /* Different origin. */ }
      try { const parent = new URL(document.referrer); if (inCloud(parent.hostname) && mailLocation(parent)) return 'icloud' } catch { /* No referring page. */ }
      return ''
    }
    let topHost = ''
    try { topHost = window.top.location.hostname } catch { /* Cross origin. */ }
    if (host === '127.0.0.1' || (!host && topHost === '127.0.0.1')) {
      for (const win of [window, window.top]) {
        try {
          const kind = new URL(win.location.href).searchParams.get('site')
          if (['gmail', 'outlook', 'icloud'].includes(kind)) return kind
        } catch { /* Another origin: no hint there. */ }
      }
    }
    // A blank frame inside iCloud (match_origin_as_fallback) has no host of its own.
    if (!host && inCloud(topHost)) { try { if (mailLocation(top.location)) return 'icloud' } catch { /* Unknown frame. */ } }
    return ''
  }
  const site = siteKind()
  if (!site) return

  // ---------- Cleaning: rebuild the signature from an allow-list so nothing can run on the mail page.
  const TAGS = new Set('table tbody thead tfoot tr td th caption colgroup col div p span b strong i em u s sup sub small a img br hr font center'.split(' '))
  const ATTRS = new Set('width height align valign bgcolor cellpadding cellspacing border colspan rowspan alt title style href src target rel dir color face size'.split(' '))
  function clean(html) {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html')
    const walk = node => {
      for (const child of [...node.children]) {
        if (!TAGS.has(child.localName)) { child.remove(); continue }
        for (const { name, value } of [...child.attributes]) {
          const v = value.trim()
          let keep = ATTRS.has(name)
          if (name === 'href') keep = /^(https?:|mailto:|tel:)/i.test(v)
          if (name === 'src') keep = /^https:/i.test(v)
          if (name === 'style') keep = !/url\s*\(|expression|@import/i.test(v.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\\/g, ''))
          if (name === 'target') keep = v === '_blank'
          if (!keep) child.removeAttribute(name)
        }
        if (child.getAttribute('target') === '_blank') child.setAttribute('rel', 'noopener noreferrer')
        walk(child)
      }
    }
    walk(doc.body)
    return doc.body.innerHTML
  }

  // ---------- Stored data from the background worker.
  let data = null
  chrome.storage.local.get('sigfree', ({ sigfree }) => { data = sigfree || null; queue() })
  // New data only affects emails opened from now on; emails already being written stay as they are.
  chrome.storage.onChanged.addListener(changes => { if (changes.sigfree) { data = changes.sigfree.newValue || null; queue() } })
  function askRefresh() {
    try { chrome.runtime.sendMessage({ type: 'sigfree:refresh' }).catch(() => {}) } catch { /* Add-on was reloaded. */ }
  }
  askRefresh()

  // Picks { key, html } for a sender address, or null for "add nothing".
  function pick(sender) {
    if (!data) return null
    if (data.sites && data.sites[site] === false) return null
    if (data.signatures && Object.keys(data.signatures).length) {
      const rule = sender && (data.rules || []).find(r => r.address === sender)
      const key = rule && data.signatures[rule.profile] ? rule.profile : (typeof data.defaultProfile === 'string' ? data.defaultProfile : data.profile)
      const sig = key && data.signatures[key]
      if (!sig) return null
      const html = clean(site === 'outlook' && sig.outlookHtml ? sig.outlookHtml : sig.html)
      return html.trim() ? { key, html } : null
    }
    const html = clean(data.html)
    return html.trim() ? { key: data.profile || 'default', html } : null
  }

  // ---------- Finding email bodies.
  const SELECTORS = {
    gmail: ['.Ap [g_editable="true"], .Am.Al.editable[contenteditable="true"], [aria-label="Message Body" i][contenteditable="true"]'],
    outlook: ['[aria-label^="Message body" i][contenteditable="true"], [data-app-section="MailCompose"] [role="textbox"][contenteditable="true"][aria-multiline="true"]'],
    icloud: [],
  }
  const topLevel = el => el.isContentEditable && !el.parentElement?.closest('[contenteditable="true"], [contenteditable=""]')
  const shown = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 }

  // Generic finder: a visible editable box at least 80 px tall, not inside another one.
  function generic() {
    const found = [...document.querySelectorAll('[contenteditable="true"], [contenteditable=""], [role="textbox"][aria-multiline="true"]')]
      .filter(el => el !== document.body && topLevel(el) && el.getBoundingClientRect().height >= 80)
    const body = document.body
    if (body && (body.isContentEditable || document.designMode === 'on') && window.innerHeight >= 80) found.push(body)
    return found
  }

  function bodies() {
    for (const selector of SELECTORS[site]) {
      const found = [...document.querySelectorAll(selector)].filter(el => topLevel(el) && shown(el))
      if (found.length) return [...new Set(found)]
    }
    return site === 'icloud' ? generic() : []
  }

  // The nearest ancestor that still holds only this one email (so we never read another compose's From).
  function composeRoot(body) {
    let root = body
    for (let el = body.parentElement, depth = 0; el && el !== document.documentElement && depth < 30; el = el.parentElement, depth++) {
      if (el.querySelectorAll('[contenteditable="true"]').length > 1) break
      root = el
    }
    return root
  }
  const emailIn = text => (String(text || '').match(EMAIL)?.[0] || '').toLowerCase()

  function senderOf(body) {
    const root = composeRoot(body)
    if (site === 'gmail') {
      const from = root.querySelector('input[name="from"]')
      if (from && emailIn(from.value)) return emailIn(from.value)
      for (const link of document.querySelectorAll('a[href*="accounts.google.com"][aria-label*="@"], a[aria-label^="Google Account" i][aria-label*="@"]')) { const found = emailIn(link.getAttribute('aria-label')); if (found) return found }
      const title = document.title.match(/ - (\S+@\S+) - Gmail\s*$/)
      return title ? title[1].toLowerCase() : ''
    }
    if (site === 'outlook') {
      for (const el of root.querySelectorAll('[aria-label^="From"]')) { const found = emailIn(el.textContent) || emailIn(el.getAttribute('aria-label')); if (found) return found }
      const account = document.querySelector('#mectrl_currentAccount_secondary')
      if (account && emailIn(account.textContent)) return emailIn(account.textContent)
      for (const el of document.querySelectorAll('header [title*="@"], [role="banner"] [title*="@"]')) { const found = emailIn(el.getAttribute('title')); if (found) return found }
      return ''
    }
    // iCloud: only a visible From field counts; otherwise the default signature.
    for (const el of root.querySelectorAll('[aria-label^="From" i], input[name="from" i], select[name="from" i]')) {
      const found = emailIn(el.value) || emailIn(el.textContent) || emailIn(el.getAttribute('aria-label'))
      if (found && shown(el)) return found
    }
    return ''
  }

  // ---------- Replies.
  const QUOTES = { gmail: '.gmail_quote, .gmail_extra, blockquote', outlook: '#divRplyFwdMsg, blockquote', icloud: 'blockquote, [type="cite"]' }
  function isReply(body) {
    if (body.querySelector(QUOTES[site])) return true
    // Gmail hides the quoted email in inline replies; there the subject box exists but is hidden (guess from Gmail's layout).
    if (site === 'gmail') {
      const subject = composeRoot(body).querySelector('input[name="subjectbox"]')
      return Boolean(subject) && !shown(subject)
    }
    return false
  }

  // ---------- Adding the signature.
  const done = new WeakSet()
  const info = new WeakMap() // body -> { block, sender, key, snapshot }
  const plain = html => { const d = new DOMParser().parseFromString(html, 'text/html'); return d.body.textContent.replace(/\s+/g, ' ').trim() }

  // Puts the block before the top-level child of body that holds the anchor.
  function before(body, anchor, block) {
    let node = anchor
    while (node.parentElement && node.parentElement !== body) node = node.parentElement
    body.insertBefore(block, node)
  }

  // An old signature inside the quoted message belongs to its author. Only edit the new reply above it.
  function inDraft(body, node) {
    if (node.closest(QUOTES[site])) return false
    const boundary = site === 'outlook' && body.querySelector('#divRplyFwdMsg')
    return !boundary || !(boundary.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)
  }
  const draftMatch = (body, selector) => [...body.querySelectorAll(selector)].find(node => inDraft(body, node))
  function draftText(body) {
    const range = document.createRange(); range.selectNodeContents(body)
    const quote = body.querySelector(QUOTES[site]); if (quote) range.setEndBefore(quote)
    return range.toString().replace(/\s+/g, ' ')
  }

  function place(body, block) {
    const empty = !body.textContent.trim() && !body.querySelector('img')
    if (site === 'gmail') {
      const native = draftMatch(body, '.gmail_signature, [data-smartmail="gmail_signature"]')
      if (native) {
        body.querySelectorAll('.gmail_signature_prefix').forEach(el => { if (inDraft(body, el)) el.remove() })
        native.replaceWith(block)
        return
      }
      const quote = body.querySelector('.gmail_quote, .gmail_extra')
      if (quote) return before(body, quote, block)
    } else if (site === 'outlook') {
      const native = draftMatch(body, '#Signature')
      if (native) { native.replaceChildren(block); return } // keep Outlook's wrapper so its own menu finds it
      const marker = body.querySelector('#appendonsend, #divRplyFwdMsg')
      if (marker) return before(body, marker, block)
    } else {
      const quote = body.querySelector('blockquote, [type="cite"]')
      if (quote) return before(body, quote, block)
    }
    if (empty && !body.firstElementChild) { const line = document.createElement('div'); line.append(document.createElement('br')); body.prepend(line) }
    body.append(block)
  }

  function makeBlock(choice) {
    const block = document.createElement('div')
    block.setAttribute(MARK, choice.key)
    block.innerHTML = choice.html
    return block
  }

  // Tell the editor the email changed. Gmail also needs a harmless key event a moment later to save the draft.
  function nudge(body) {
    body.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }))
    if (site !== 'gmail') return
    setTimeout(() => {
      for (const type of ['keydown', 'keyup']) {
        const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, key: '.', code: 'Period' })
        Object.defineProperty(event, 'keyCode', { get: () => 190 })
        Object.defineProperty(event, 'which', { get: () => 190 })
        body.dispatchEvent(event)
      }
    }, 0)
  }

  function add(body) {
    done.add(body)
    body.setAttribute(DONE, '')
    askRefresh() // keeps the saved copy fresh while mail is open (at most once a minute)
    if (data?.sites?.[site] === false || (data?.replies === false && isReply(body))) return
    const sender = senderOf(body)
    const choice = pick(sender)
    if (!choice) {
      info.set(body, { sender, block: null })
      return
    }
    // A reopened draft may already hold the signature (Gmail drops our marker when it saves).
    const text = plain(choice.html)
    if (text.length > 10 && draftText(body).includes(text)) return
    const block = makeBlock(choice)
    place(body, block)
    const record = { block, sender, key: choice.key, snapshot: block.innerHTML }
    info.set(body, record)
    nudge(body)

  }

  // From menu changed: swap our block for the right profile, only if you have not touched it.
  function followSender(body) {
    const record = info.get(body)
    if (!record || data?.sites?.[site] === false || (record.block && !body.contains(record.block))) return
    const sender = senderOf(body)
    if (sender === record.sender) return
    record.sender = sender
    if (!record.block) {
      if (!draftMatch(body, `[${MARK}]`)) add(body)
      return
    }
    if (record.block.innerHTML !== record.snapshot) return // you edited it: leave it alone
    const choice = pick(sender)
    if (!choice) {
      record.block.remove()
      info.set(body, { sender, block: null })
      nudge(body)
      return
    }
    if (choice.key === record.key) return
    const block = makeBlock(choice)
    record.block.replaceWith(block)
    Object.assign(record, { block, key: choice.key, snapshot: block.innerHTML })
    nudge(body)
  }

  function scan() {
    if (!data) return
    for (const body of bodies()) {
      if (done.has(body)) { followSender(body); continue }
      if (body.hasAttribute(DONE) || draftMatch(body, `[${MARK}]`)) { done.add(body); continue }
      add(body)
    }
  }

  // One observer per frame, at most one scan every 400 ms, nothing when no email is open.
  let timer = 0
  function queue() {
    if (timer) return
    timer = setTimeout(() => {
      timer = 0
      try { scan() } catch { /* Never break the page. */ }
    }, 400)
  }
  new MutationObserver(queue).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['value'] })
  document.addEventListener('change', queue, true)
})()
