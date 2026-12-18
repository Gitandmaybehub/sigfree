// Tests the SigFree Chrome add-on in a hidden test browser against stand-in mail pages.
// Nothing here touches real Gmail, Outlook, iCloud.com, the real SigFree server or the owner's Chrome:
// a temp local server plays both the mail sites and SigFree, and the add-on loads into a throwaway profile.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findPlaywright } from './playwright-path.mjs'
const cache = process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), 'Library/Caches/ms-playwright')
const executablePath = existsSync(cache) ? readdirSync(cache).filter(n => /^chromium-\d+$/.test(n)).sort((a,b) => +b.split('-')[1] - +a.split('-')[1]).flatMap(n => ['chrome-mac-arm64','chrome-mac-x64'].map(dir => join(cache,n,dir,'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'))).find(existsSync) : undefined
const { playwright: { chromium } } = await findPlaywright('chromium', { channel: 'chromium', executablePath })

// ---------- What the stand-in SigFree server sends.
const dirty = '<table><tr><td style="color:#123456">WORK SIG'
  + '<img src="https://example.com/a.png" width="80" alt="good" onerror="window.hacked=1">'
  + '<img src="http://example.com/b.png" alt="plainhttp">'
  + '<a href="javascript:alert(1)" title="jslink">bad</a><a href="https://example.com" target="_blank">site</a>'
  + '<span style="background:url(https://example.com/bg.png)" title="bg">bg</span>'
  + '<script>window.hacked=1</script><style>body{display:none}</style></td></tr></table>'
const oldPayload = { html: '<div>OLD SIG</div>', profile: 'work', signatures: {}, defaultProfile: 'work', updatedAt: 1 }
const newPayload = (changes = {}) => ({
  html: '<div>TOP SIG</div>', profile: 'work', updatedAt: 2,
  signatures: {
    work: { label: 'Work', html: dirty, outlookHtml: '<div>WORK OUTLOOK SIG</div>' },
    personal: { label: 'Personal', html: '<div>PERSONAL SIG</div>' },
  },
  rules: [{ address: 'a@example.com', profile: 'work' }, { address: 'b@example.net', profile: 'personal' }],
  defaultProfile: 'work',
  sites: { gmail: true, outlook: true, icloud: true },
  replies: true,
  ...changes,
})

// ---------- Stand-in mail pages that copy each site's compose layout.
const gmailCompose = (from, body) => `<!doctype html><title>Inbox - a@example.com - Gmail</title>
<div class="M9"><input name="subjectbox" value="Hi">
<input type="hidden" name="from" id="from" value="${from}">
<div class="Ap"><div id="body" class="Am Al editable" g_editable="true" contenteditable="true" role="textbox" style="min-height:160px">${body}</div></div></div>`
const pages = {
  '/gmail-new': gmailCompose('b@example.net', ''),
  '/gmail-native': gmailCompose('a@example.com', '<div><br></div><div class="gmail_signature_prefix">-- </div><div class="gmail_signature" data-smartmail="gmail_signature">Old Gmail sig</div>'),
  '/gmail-reply': gmailCompose('a@example.com', '<div><br></div><div class="gmail_quote"><div>On Monday someone wrote:</div><blockquote>Old email</blockquote></div>'),
  '/gmail-quoted-native': gmailCompose('a@example.com', '<p>My unfinished reply</p><div class="gmail_quote"><div class="gmail_signature_prefix">--</div><div class="gmail_signature" data-sigfree-signature="other">Original sender signature</div></div>'),
  '/gmail-settings': '<div id="body" contenteditable="true" aria-label="Signature" style="height:240px">Existing preference</div>',
  '/outlook-settings': '<div id="body" role="textbox" aria-label="Signature settings" aria-multiline="true" contenteditable="true" style="height:240px">Existing preference</div>',
  '/gmail-from': gmailCompose('a@example.com', ''),
  '/outlook-new': `<!doctype html><header><span title="me@example.org">Me</span></header>
<button aria-label="From: a@example.com">a@example.com</button>
<div id="body" role="textbox" contenteditable="true" aria-multiline="true" aria-label="Message body" style="min-height:160px"><div><br></div><div id="Signature"><div>Old Outlook sig</div></div></div>`,
  '/outlook-reply': `<!doctype html><button aria-label="From: b@example.net">b@example.net</button>
<div id="body" role="textbox" contenteditable="true" aria-multiline="true" aria-label="Message body" style="min-height:160px"><div><br></div><div id="divRplyFwdMsg">From: someone</div><div>Old email</div></div>`,
  '/icloud': '<!doctype html><iframe id="frame" src="/icloud-frame" style="width:600px;height:300px"></iframe>',
  '/icloud-frame': '<!doctype html><body contenteditable="true" style="min-height:200px"><div><br></div><blockquote type="cite">Old email</blockquote></body>',
  '/icloud-new': '<!doctype html><iframe id="frame" src="/icloud-frame-new" style="width:600px;height:300px"></iframe>',
  '/icloud-frame-new': '<!doctype html><body contenteditable="true" style="min-height:200px"></body>',
}

let payload = oldPayload
const addonHeaders = []
const server = createServer((req, res) => {
  const path = req.url.split('?')[0]
  if (path === '/api/webmail-signature') {
    addonHeaders.push(req.headers['x-sigfree-addon'])
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(payload)); return
  }
  if (!pages[path]) { res.writeHead(404); res.end(); return }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(pages[path])
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${server.address().port}`

// ---------- Test copy of the add-on, pointed at the stand-in server.
const dir = await mkdtemp(join(tmpdir(), 'sigfree-ext-'))
const ext = join(dir, 'extension')
await cp(fileURLToPath(new URL('../extension', import.meta.url)), ext, { recursive: true })
const manifest = JSON.parse(await readFile(join(ext, 'manifest.json'), 'utf8'))
const version = manifest.version
manifest.content_scripts[1].matches.push(`${origin}/*`) // the all-frames entry, so the iCloud-like frame is covered
manifest.host_permissions.push(`${origin}/*`)
await writeFile(join(ext, 'manifest.json'), JSON.stringify(manifest))
await writeFile(join(ext, 'background.js'), (await readFile(join(ext, 'background.js'), 'utf8')).replace('http://127.0.0.1:8793', origin))

const context = await chromium.launchPersistentContext(join(dir, 'profile'), {
  channel: 'chromium', headless: true, executablePath,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
})
const results = []
const check = (name, fn) => fn().then(() => results.push(name))

try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker')
  const extId = new URL(worker.url()).host
  const stored = () => worker.evaluate(() => chrome.storage.local.get('sigfree').then(r => r.sigfree))
  // Wait for the install-time fetch, then serve new data whenever a test changes it.
  for (let i = 0; i < 50 && !(await stored()); i++) await new Promise(r => setTimeout(r, 100))
  const serve = async next => { payload = next; await worker.evaluate(() => refresh(true)) }

  async function open(path, site) {
    const tab = await context.newPage()
    await tab.goto(`${origin}${path}?site=${site}`)
    return tab
  }
  const block = (tab, scope = '#body') => tab.locator(`${scope} [data-sigfree-signature]`)
  const none = async (tab, scope) => { await tab.waitForTimeout(1500); assert.equal(await block(tab, scope).count(), 0) }

  await check('header reaches SigFree', async () => {
    assert.ok(addonHeaders.length > 0, 'the add-on asked the stand-in server')
    assert.equal(addonHeaders[0], version)
  })

  await check('old server (html only) still works', async () => {
    const tab = await open('/gmail-new', 'gmail')
    await block(tab).waitFor({ timeout: 10000 })
    assert.match(await block(tab).innerText(), /OLD SIG/)
    await tab.close()
  })

  await serve(newPayload())
  assert.equal((await stored()).defaultProfile, 'work', 'new data saved')

  await check('Gmail new email: right profile per From rule, empty line above, cleaned, added once, deletion kept', async () => {
    const tab = await open('/gmail-new', 'gmail')
    await block(tab).waitFor({ timeout: 10000 })
    assert.equal(await block(tab).getAttribute('data-sigfree-signature'), 'personal')
    assert.match(await block(tab).innerText(), /PERSONAL SIG/)
    assert.equal(await tab.evaluate(() => document.querySelector('#body').firstElementChild.matches('div:not([data-sigfree-signature])')), true)
    await tab.waitForTimeout(1600)
    assert.equal(await tab.locator('[data-sigfree-signature]').count(), 1)
    await tab.evaluate(() => document.querySelector('[data-sigfree-signature]').remove())
    await tab.waitForTimeout(1600)
    assert.equal(await tab.locator('[data-sigfree-signature]').count(), 0, 'deleted stays deleted')
    await tab.close()
  })

  await check('cleaner strips unsafe parts', async () => {
    const tab = await open('/gmail-reply', 'gmail')
    const added = block(tab)
    await added.waitFor({ timeout: 10000 })
    assert.equal(await added.getAttribute('data-sigfree-signature'), 'work')
    assert.equal(await added.locator('img[alt="good"][src="https://example.com/a.png"]').count(), 1, 'https picture kept')
    assert.equal(await added.locator('[onerror], script, style').count(), 0)
    assert.equal(await added.locator('a[title="jslink"][href]').count(), 0, 'javascript: link removed')
    assert.equal(await added.locator('img[alt="plainhttp"][src]').count(), 0, 'http picture source removed')
    assert.equal(await added.locator('span[title="bg"][style]').count(), 0, 'url( style removed')
    assert.equal(await added.locator('a[href="https://example.com"]').count(), 1)
    assert.equal(await added.locator('td[style*="color"]').count(), 1, 'safe styles kept')
    assert.equal(await tab.evaluate(() => window.hacked), undefined)
    assert.equal(await tab.evaluate(() => document.body.style.display), '')
    // Reply: above Gmail's quote.
    assert.equal(await tab.evaluate(() => document.querySelector('[data-sigfree-signature]').nextElementSibling.matches('.gmail_quote')), true)
    await tab.close()
  })

  await check('Gmail own signature replaced, never doubled', async () => {
    const tab = await open('/gmail-native', 'gmail')
    await block(tab).waitFor({ timeout: 10000 })
    await tab.waitForTimeout(1200)
    assert.equal(await tab.locator('.gmail_signature, [data-smartmail="gmail_signature"], .gmail_signature_prefix').count(), 0)
    assert.equal(await tab.locator('[data-sigfree-signature]').count(), 1)
    assert.match(await block(tab).innerText(), /WORK SIG/)
    await tab.close()
  })

  await check('only the reply is changed, never the quoted author', async () => {
    const tab = await open('/gmail-quoted-native','gmail'); await tab.locator('#body > [data-sigfree-signature="work"]').waitFor();
    assert.equal(await tab.locator('.gmail_quote .gmail_signature').innerText(), 'Original sender signature'); assert.equal(await tab.locator('.gmail_quote .gmail_signature_prefix').count(),1)
    assert.equal(await tab.locator('#body > p').innerText(), 'My unfinished reply'); await tab.close()
  })
  await check('signature settings are not draft editors', async () => {
    for (const site of ['gmail','outlook']) { const tab=await open('/'+site+'-settings',site); await none(tab); assert.equal(await tab.locator('#body').innerText(),'Existing preference'); await tab.close() }
  })

  const switchFrom = (tab, address) => tab.evaluate(a => {
    const from = document.querySelector('#from'); from.value = a; from.setAttribute('value', a)
  }, address)

  await check('Gmail From switch swaps the profile', async () => {
    const tab = await open('/gmail-from', 'gmail')
    await block(tab).waitFor({ timeout: 10000 })
    assert.equal(await block(tab).getAttribute('data-sigfree-signature'), 'work')
    await tab.waitForTimeout(1200)
    await switchFrom(tab, 'b@example.net')
    await tab.locator('#body [data-sigfree-signature="personal"]').waitFor({ timeout: 5000 })
    assert.equal(await tab.locator('[data-sigfree-signature]').count(), 1)
    await tab.close()
  })

  await check('edited signature is not replaced on From switch', async () => {
    const tab = await open('/gmail-from', 'gmail')
    await block(tab).waitFor({ timeout: 10000 })
    await tab.waitForTimeout(1200)
    await tab.evaluate(() => { document.querySelector('[data-sigfree-signature] td').append(' my edit') })
    await switchFrom(tab, 'b@example.net')
    await tab.waitForTimeout(1500)
    assert.equal(await block(tab).getAttribute('data-sigfree-signature'), 'work')
    assert.match(await block(tab).innerText(), /my edit/)
    await tab.close()
  })

  await check('Outlook: outlookHtml inside #Signature', async () => {
    const tab = await open('/outlook-new', 'outlook')
    await tab.locator('#Signature [data-sigfree-signature]').waitFor({ timeout: 10000 })
    assert.match(await tab.locator('#Signature').innerText(), /WORK OUTLOOK SIG/)
    assert.doesNotMatch(await tab.locator('#Signature').innerText(), /Old Outlook sig/)
    assert.equal(await tab.locator('[data-sigfree-signature]').count(), 1)
    await tab.close()
  })

  await check('Outlook reply: above #divRplyFwdMsg, rule picks personal', async () => {
    const tab = await open('/outlook-reply', 'outlook')
    await block(tab).waitFor({ timeout: 10000 })
    assert.equal(await block(tab).getAttribute('data-sigfree-signature'), 'personal')
    assert.equal(await tab.evaluate(() => document.querySelector('[data-sigfree-signature]').nextElementSibling.id), 'divRplyFwdMsg')
    await tab.close()
  })

  await check('iCloud-like frame: default profile, above the quote', async () => {
    const tab = await open('/icloud', 'icloud')
    const frame = tab.frameLocator('#frame')
    await frame.locator('[data-sigfree-signature]').waitFor({ timeout: 10000 })
    assert.equal(await frame.locator('[data-sigfree-signature]').getAttribute('data-sigfree-signature'), 'work')
    assert.match(await frame.locator('[data-sigfree-signature]').innerText(), /WORK SIG/)
    assert.equal(await frame.locator('body').evaluate(b => b.querySelector('[data-sigfree-signature]').nextElementSibling.matches('blockquote')), true)
    await tab.close()
  })

  await serve(newPayload({ sites: { gmail: false, outlook: true, icloud: true } }))
  await check('switched-off site adds nothing', async () => {
    const tab = await open('/gmail-new', 'gmail')
    await none(tab)
    await tab.close()
    const other = await open('/outlook-reply', 'outlook')
    await block(other).waitFor({ timeout: 10000 })
    await other.close()
  })

  await serve(newPayload({ replies: false }))
  await check('replies:false skips replies, keeps new emails', async () => {
    for (const [path, site] of [['/gmail-reply', 'gmail'], ['/outlook-reply', 'outlook']]) {
      const tab = await open(path, site)
      await none(tab)
      await tab.close()
    }
    const icloud = await open('/icloud', 'icloud')
    await icloud.waitForTimeout(1500)
    assert.equal(await icloud.frameLocator('#frame').locator('[data-sigfree-signature]').count(), 0)
    await icloud.close()
    const fresh = await open('/icloud-new', 'icloud')
    await fresh.frameLocator('#frame').locator('[data-sigfree-signature]').waitFor({ timeout: 10000 })
    await fresh.close()
  })

  await serve(newPayload({ defaultProfile: '' }))
  await check('no rule and empty default adds nothing', async () => {
    const tab = await open('/icloud-new', 'icloud')
    await tab.waitForTimeout(1500)
    assert.equal(await tab.frameLocator('#frame').locator('[data-sigfree-signature]').count(), 0)
    await tab.close()
  })

  await check('popup shows its status line', async () => {
    const tab = await context.newPage()
    await tab.goto(`chrome-extension://${extId}/popup.html`)
    await tab.waitForFunction(() => document.getElementById('status').textContent.trim().length > 1)
    assert.equal((await tab.locator('#status').innerText()).trim(), 'Connected, 2 profiles')
    assert.equal(await tab.locator('.switch[aria-checked="true"]').count(), 3)
    assert.equal(await tab.locator('button').innerText(), 'Open SigFree')
    await tab.close()
  })

  console.log(`PASS: ${results.length} add-on checks (Gmail, Outlook, iCloud stand-ins, cleaner, rules, popup)`)
} catch (error) {
  console.error(`Passed before failure: ${results.join('; ')}`)
  throw error
} finally {
  await context.close()
  server.close()
  await rm(dir, { recursive: true, force: true })
}
