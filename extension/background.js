// Reads the signatures SigFree saved on this Mac and keeps a copy, so mail pages still get them
// when SigFree is closed. The X-Sigfree-Addon header tells the app the add-on is alive.
const SOURCE = 'http://127.0.0.1:8793/api/webmail-signature'
const FLOOR = 60 * 1000 // ask SigFree at most once a minute, unless the popup asks
const VERSION = chrome.runtime.getManifest().version
let running = null

const isText = value => typeof value === 'string'

// Keep only the fields the add-on uses, with the right types. An old server sends only html.
function tidy(raw) {
  const data = { html: isText(raw?.html) ? raw.html : '', profile: isText(raw?.profile) ? raw.profile : '', updatedAt: raw?.updatedAt ?? null }
  if (raw?.signatures && typeof raw.signatures === 'object') {
    data.signatures = {}
    for (const [key, sig] of Object.entries(raw.signatures)) {
      if (!sig || !isText(sig.html)) continue
      data.signatures[key] = { label: isText(sig.label) ? sig.label : key, html: sig.html }
      if (isText(sig.outlookHtml) && sig.outlookHtml) data.signatures[key].outlookHtml = sig.outlookHtml
    }
  }
  if (Array.isArray(raw?.rules)) {
    data.rules = raw.rules
      .filter(rule => rule && isText(rule.address) && isText(rule.profile))
      .map(rule => ({ address: rule.address.trim().toLowerCase(), profile: rule.profile }))
  }
  if (isText(raw?.defaultProfile)) data.defaultProfile = raw.defaultProfile
  if (raw?.sites && typeof raw.sites === 'object') {
    data.sites = {}
    for (const site of ['gmail', 'outlook', 'icloud']) if (typeof raw.sites[site] === 'boolean') data.sites[site] = raw.sites[site]
  }
  if (typeof raw?.replies === 'boolean') data.replies = raw.replies
  return data
}

async function fetchNow() {
  let ok = false
  try {
    const response = await fetch(SOURCE, { cache: 'no-store', headers: { 'X-Sigfree-Addon': VERSION } })
    if (response.ok) {
      const data = tidy(await response.json())
      ok = true
      const { sigfree } = await chrome.storage.local.get('sigfree')
      // Only write when something changed, so open mail tabs are not woken for nothing.
      if (JSON.stringify(sigfree) !== JSON.stringify(data)) await chrome.storage.local.set({ sigfree: data })
    }
  } catch { /* SigFree is not running: keep the saved copy. */ }
  await chrome.storage.local.set({ sigfreeStatus: { ok, checkedAt: Date.now() } })
}

async function refresh(force) {
  if (running) return running
  const { sigfreeStatus } = await chrome.storage.local.get('sigfreeStatus')
  if (!force && sigfreeStatus && Date.now() - sigfreeStatus.checkedAt < FLOOR) return
  running = fetchNow().finally(() => { running = null })
  return running
}

// Version 1.0.0 saved one signature under "signature". Carry it over until SigFree answers.
async function carryOver() {
  const { sigfree, signature } = await chrome.storage.local.get(['sigfree', 'signature'])
  if (!sigfree && signature && isText(signature.html)) {
    await chrome.storage.local.set({ sigfree: { html: signature.html, profile: '', updatedAt: signature.updatedAt ?? null } })
  }
  if (signature) await chrome.storage.local.remove('signature')
}

chrome.runtime.onInstalled.addListener(() => { carryOver().finally(() => refresh(true)) })
chrome.runtime.onStartup.addListener(() => { refresh(true) })
chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message?.type !== 'sigfree:refresh') return false
  refresh(Boolean(message.force)).finally(() => respond(true))
  return true
})
