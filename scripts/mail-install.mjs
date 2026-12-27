// Apple Mail signature writer for SigFree.
// Everything that touches the Mac (Mail running, quit, open) comes in through `sys`,
// so tests can run all of this on temp folders.
import { readFile, writeFile, rename, readdir, stat, mkdir, copyFile, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID, createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

// ---------- Quoted-printable ----------

const hex = byte => '=' + byte.toString(16).toUpperCase().padStart(2, '0')

// Encode text as quoted-printable: UTF-8 bytes, lines of at most 76 characters.
export function qpEncode(text) {
  return text.replace(/\r\n?/g, '\n').split('\n').map(line => {
    const bytes = Buffer.from(line, 'utf8')
    const tokens = []
    bytes.forEach((byte, index) => {
      const last = index === bytes.length - 1
      if ((byte === 32 || byte === 9) && !last) tokens.push(String.fromCharCode(byte))
      else if (byte >= 33 && byte <= 126 && byte !== 61) tokens.push(String.fromCharCode(byte))
      else tokens.push(hex(byte))
    })
    const out = []
    let current = ''
    for (const token of tokens) {
      // 75 leaves room for the "=" soft break, so no line passes 76.
      if (current.length + token.length > 75) { out.push(current + '='); current = '' }
      current += token
    }
    out.push(current)
    return out.join('\n')
  }).join('\n')
}

export function qpDecode(text) {
  const joined = text.replace(/=\r?\n/g, '')
  const bytes = []
  for (let i = 0; i < joined.length; i++) {
    if (joined[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(joined.slice(i + 1, i + 3))) {
      bytes.push(parseInt(joined.slice(i + 1, i + 3), 16)); i += 2
    } else bytes.push(...Buffer.from(joined[i], 'utf8'))
  }
  return Buffer.from(bytes).toString('utf8')
}

// ---------- Signature file ----------

// The page already cleans the HTML; this is a second safety pass.
export function cleanHtml(html) {
  return html
    .replace(/<script\b[\s\S]*?(<\/script\s*>|$)/gi, '')
    .replace(/<style\b[\s\S]*?(<\/style\s*>|$)/gi, '')
    .replace(/<[^>]+>/g, tag => tag.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ''))
}

export function signatureFile(html) {
  const header = [
    'Content-Transfer-Encoding: quoted-printable',
    'Content-Type: text/html;',
    '\tcharset=utf-8',
    `Message-Id: <${randomUUID().toUpperCase()}>`,
    'Mime-Version: 1.0 (Mac OS X Mail 16.0 \\(3864.700.51.1.1\\))',
  ].join('\n')
  return `${header}\n\n${qpEncode(`<body dir="auto">${cleanHtml(html)}</body>`)}`
}

// ---------- Plists ----------

const xmlEscape = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function plistValue(value, indent) {
  const pad = '\t'.repeat(indent)
  if (typeof value === 'string') return `${pad}<string>${xmlEscape(value)}</string>`
  if (typeof value === 'boolean') return `${pad}<${value}/>`
  if (typeof value === 'number') return Number.isInteger(value) ? `${pad}<integer>${value}</integer>` : `${pad}<real>${value}</real>`
  if (Array.isArray(value)) {
    if (!value.length) return `${pad}<array/>`
    return `${pad}<array>\n${value.map(item => plistValue(item, indent + 1)).join('\n')}\n${pad}</array>`
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value)
    if (!keys.length) return `${pad}<dict/>`
    return `${pad}<dict>\n${keys.map(key => `${pad}\t<key>${xmlEscape(key)}</key>\n${plistValue(value[key], indent + 1)}`).join('\n')}\n${pad}</dict>`
  }
  throw new Error('Mail settings hold a value SigFree cannot write.')
}

export function plistXml(value) {
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n'
    + `<plist version="1.0">\n${plistValue(value, 0)}\n</plist>\n`
}

// Reads a plist through the Mac's own converter. A missing file gives `fallback`.
export async function readPlist(file, fallback) {
  try { await stat(file) } catch (error) { if (error.code === 'ENOENT') return fallback; throw error }
  try {
    const { stdout } = await run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file], { timeout: 10000, maxBuffer: 20e6 })
    return JSON.parse(stdout)
  } catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code) || /not permitted|permission/i.test(error.stderr || '')) throw Object.assign(new Error('access'), { code: 'EPERM' })
    throw new Error('Could not read Mail\'s signature list.')
  }
}

async function writeAtomic(file, content) {
  const temp = join(dirname(file), `.sigfree-${randomUUID()}.tmp`)
  try { await writeFile(temp, content); await rename(temp, file) } catch (error) { await rm(temp, { force: true }); throw error }
}

// ---------- Folders ----------

async function highestVersion(base, inner) {
  try {
    const names = (await readdir(base)).filter(name => /^V\d+$/.test(name)).sort((a, b) => Number(b.slice(1)) - Number(a.slice(1)))
    for (const name of names) {
      const dir = join(base, name, ...inner)
      try { if ((await stat(dir)).isDirectory()) return dir } catch { /* try the next one */ }
    }
  } catch { /* folder missing or locked */ }
  return null
}

export async function mailDirs(env = process.env) {
  const local = env.SIGFREE_MAIL_DIR
    || await highestVersion(join(homedir(), 'Library/Mail'), ['MailData', 'Signatures'])
    || join(homedir(), 'Library/Mail/V10/MailData/Signatures')
  const icloud = env.SIGFREE_MAIL_ICLOUD_DIR
    || await highestVersion(join(homedir(), 'Library/Mobile Documents/com~apple~mail/Data'), ['Signatures'])
  return { local, icloud: icloud || null }
}

async function folderState(dir) {
  try { await readdir(dir); return 'ok' } catch (error) {
    if (error.code === 'ENOENT') return 'missing'
    if (['EPERM', 'EACCES'].includes(error.code)) return 'denied'
    throw error
  }
}

async function exists(dir) {
  if (!dir) return false
  try { return (await stat(dir)).isDirectory() } catch { return false }
}

// ---------- Real Mac helpers (the server passes these; tests never do) ----------

export const realSystem = {
  async isMailRunning() {
    try { await run('/usr/bin/pgrep', ['-x', 'Mail'], { timeout: 5000 }); return true } catch { return false }
  },
  async quitMail() { await run('/usr/bin/osascript', ['-e', 'tell application "Mail" to quit'], { timeout: 10000 }) },
  async openMail() { await run('/usr/bin/open', ['-g', '-a', 'Mail'], { timeout: 10000 }) },
}

// ---------- Reading what Mail has ----------

function accountEmail(url) {
  const match = /^[a-z0-9+.-]+:\/\/([^/?#]*)/i.exec(url || '')
  if (!match) return ''
  let part = match[1]
  if (part.includes('@')) part = part.slice(0, part.lastIndexOf('@'))
  try { part = decodeURIComponent(part) } catch { /* keep as is */ }
  return part.split(';')[0].toLowerCase()
}

// What a signature file holds now, as a short fingerprint, so the page can tell if Mail is up to date.
export function htmlHash(html) {
  return createHash('sha256').update(html).digest('hex').slice(0, 16)
}

export function signatureBody(text) {
  const body = qpDecode(text.replace(/\r\n/g, '\n').split('\n\n').slice(1).join('\n\n'))
  const match = /^<body[^>]*>([\s\S]*)<\/body>\s*$/i.exec(body.trim())
  return match ? match[1] : body
}

async function signatureHash(dir, id) {
  if (!/^[\w-]+$/.test(id)) return ''
  try { return htmlHash(signatureBody(await readFile(join(dir, `${id}.mailsignature`), 'utf8'))) } catch { return '' }
}

async function readManaged(dataDir) {
  try { return JSON.parse(await readFile(join(dataDir, 'mail-signatures.json'), 'utf8')) } catch { return {} }
}

export async function mailInfo({ dirs, dataDir, sys }) {
  const access = await folderState(dirs.local)
  const running = await sys.isMailRunning()
  const result = { available: access === 'ok', access, running, accounts: [], signatures: [] }
  if (access !== 'ok') return result
  try {
    const all = await readPlist(join(dirs.local, 'AllSignatures.plist'), [])
    const map = await readPlist(join(dirs.local, 'AccountsMap.plist'), {})
    const managed = await readManaged(dataDir)
    const byUuid = Object.fromEntries(Object.entries(managed).map(([profile, uuid]) => [uuid, profile]))
    result.signatures = []
    for (const entry of Array.isArray(all) ? all : []) {
      const id = entry.SignatureUniqueId || ''
      result.signatures.push({ id, name: entry.SignatureName || '', profile: byUuid[id] || '', hash: await signatureHash(dirs.local, id) })
    }
    const seen = new Map()
    for (const [id, entry] of Object.entries(map && typeof map === 'object' ? map : {})) {
      const email = accountEmail(entry?.AccountURL) || id
      // The SigFree profile this account uses now, if any.
      const signatures = Array.isArray(entry?.Signatures) ? entry.Signatures.filter(uuid => typeof uuid === 'string') : []
      const profile = signatures.map(uuid => byUuid[uuid]).find(Boolean) || ''
      const account = seen.get(email)
      if (account) {
        account.ids.push(id)
        account.signatures = [...new Set([...account.signatures, ...signatures])]
        if (!account.profile) account.profile = profile
      } else {
        const next = { id, email, ids: [id], profile, signatures: [...new Set(signatures)] }; seen.set(email, next); result.accounts.push(next)
      }
    }
  } catch (error) {
    if (error.code === 'EPERM') return { ...result, available: false, access: 'denied' }
    throw error
  }
  return result
}

// ---------- Install ----------

const accessReply = { ok: false, code: 'access', error: 'SigFree needs Full Disk Access to reach Mail\'s signature folder.' }
const missingReply = { ok: false, code: 'missing', error: 'Mail\'s signature folder was not found. Open Mail once, then try again.' }
const quitReply = { ok: false, code: 'quit', error: 'SigFree could not quit Mail. Quit Mail with Command Q, then press Install again.' }

function checkRequest({ signatures, assign }) {
  if (!Array.isArray(signatures) || signatures.length > 30) throw new Error('Choose between 1 and 30 signatures to install.')
  if (!signatures.length && !assign) throw new Error('Choose a signature to install.')
  const profiles = new Set()
  for (const item of signatures) {
    if (!item || typeof item.profile !== 'string' || !item.profile || item.profile.length > 100) throw new Error('A signature is missing its profile.')
    if (typeof item.name !== 'string' || !item.name.trim() || item.name.length > 100) throw new Error('Give each signature a name.')
    if (typeof item.html !== 'string' || item.html.length > 300000) throw new Error('A signature is too large.')
    if (item.replace !== undefined && (typeof item.replace !== 'string' || !/^[\w-]{1,80}$/.test(item.replace))) throw new Error('The Mail signature to replace is not valid.')
    if (profiles.has(item.profile)) throw new Error('A profile is listed twice.')
    profiles.add(item.profile)
  }
  if (assign !== undefined && (!assign || typeof assign !== 'object' || Array.isArray(assign)
    || Object.values(assign).some(value => typeof value !== 'string'))) throw new Error('Account choices are not valid.')
}

async function lockedWrite(file, content) {
  await run('/usr/bin/chflags', ['nouchg', file]).catch(() => {})
  await writeAtomic(file, content)
  await run('/usr/bin/chflags', ['uchg', file]).catch(() => {})
}

async function backupPlists(dataDir, files) {
  const root = join(dataDir, 'mail-backups')
  const folder = join(root, new Date().toISOString().replace(/[:.]/g, '-'))
  await mkdir(folder, { recursive: true })
  for (const [label, file] of files) {
    try { await copyFile(file, join(folder, label)) } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  const folders = (await readdir(root)).sort().reverse()
  for (const old of folders.slice(10)) await rm(join(root, old), { recursive: true, force: true })
}

async function waitForQuit(sys, ms = 15000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (!(await sys.isMailRunning())) return true
    await new Promise(done => setTimeout(done, 250))
  }
  return !(await sys.isMailRunning())
}

export async function installMail({ dirs, dataDir, signatures = [], assign, restart = false, sys }) {
  checkRequest({ signatures, assign })
  const state = await folderState(dirs.local)
  if (state === 'missing') return missingReply
  if (state === 'denied') return accessReply
  try {
    return await install({ dirs, dataDir, signatures, assign, restart, sys })
  } catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code)) return accessReply
    throw error
  }
}

async function install({ dirs, dataDir, signatures, assign, restart, sys }) {
  const localAll = join(dirs.local, 'AllSignatures.plist')
  const localMap = join(dirs.local, 'AccountsMap.plist')
  const icloud = await exists(dirs.icloud) ? dirs.icloud : null
  const icloudAll = icloud && join(icloud, 'AllSignatures.plist')

  const all = await readPlist(localAll, [])
  const accounts = await readPlist(localMap, {})
  const cloudAll = icloud ? await readPlist(icloudAll, []) : null
  if (!Array.isArray(all) || (cloudAll && !Array.isArray(cloudAll)) || !accounts || typeof accounts !== 'object') {
    throw new Error('Mail\'s signature list looks damaged. Open Mail settings once, then try again.')
  }
  const managed = await readManaged(dataDir)

  // Work out the plan for each signature. A profile keeps its Mail signature; a new one can take over
  // a Mail signature SigFree does not manage yet (`replace`), or one with the same name.
  const managedIds = new Set(Object.values(managed))
  const plan = signatures.map(item => {
    const name = item.name.trim()
    let id = managed[item.profile]
    if (item.replace && !all.some(entry => entry.SignatureUniqueId === id)) {
      if (!all.some(entry => entry.SignatureUniqueId === item.replace)) throw new Error('That Mail signature is gone. Reload SigFree and try again.')
      if (managedIds.has(item.replace)) throw new Error('Another SigFree signature already uses that Mail signature.')
      id = item.replace
    }
    if (!id) id = all.find(entry => entry.SignatureName === name && !managedIds.has(entry.SignatureUniqueId))?.SignatureUniqueId
    if (!id) id = randomUUID().toUpperCase()
    const entry = all.find(found => found.SignatureUniqueId === id)
    const cloudEntry = cloudAll?.find(found => found.SignatureUniqueId === id)
    return { ...item, name, id, created: !entry,
      plistChange: !entry || entry.SignatureName !== name || (cloudAll && (!cloudEntry || cloudEntry.SignatureName !== name)) }
  })
  if (new Set(plan.map(item => item.id)).size !== plan.length) throw new Error('Two signatures point at the same Mail signature.')
  const nextManaged = { ...managed, ...Object.fromEntries(plan.map(item => [item.profile, item.id])) }

  // New lists, keeping every entry SigFree does not manage exactly as it was.
  const upsert = list => {
    const next = list.map(entry => ({ ...entry }))
    for (const item of plan) {
      const entry = next.find(found => found.SignatureUniqueId === item.id)
      if (entry) entry.SignatureName = item.name
      else next.push({ SignatureIsRich: true, SignatureName: item.name, SignatureUniqueId: item.id })
    }
    return next
  }
  const nextAll = upsert(all)
  const nextCloud = cloudAll && upsert(cloudAll)

  let assigned = 0
  const nextAccounts = structuredClone(accounts)
  if (assign) {
    const ours = new Set(Object.values(nextManaged))
    for (const [accountId, profile] of Object.entries(assign)) {
      const account = nextAccounts[accountId]
      if (!account || typeof account !== 'object') continue
      if (profile && !nextManaged[profile]) throw new Error('Install that signature before giving it to an account.')
      const kept = (Array.isArray(account.Signatures) ? account.Signatures : []).filter(id => !ours.has(id))
      account.Signatures = profile ? [...kept, nextManaged[profile]] : kept
      assigned++
    }
  }
  const allChanged = JSON.stringify(nextAll) !== JSON.stringify(all)
  const cloudChanged = Boolean(nextCloud) && JSON.stringify(nextCloud) !== JSON.stringify(cloudAll)
  const mapChanged = JSON.stringify(nextAccounts) !== JSON.stringify(accounts)
  const plistChange = allChanged || cloudChanged || mapChanged

  const writeFiles = async items => {
    for (const item of items) {
      if (typeof item.id !== 'string' || !/^[\w-]+$/.test(item.id)) throw new Error('That Mail signature ID is not valid.')
      const content = signatureFile(item.html)
      await lockedWrite(join(dirs.local, `${item.id}.mailsignature`), content)
      if (icloud) await lockedWrite(join(icloud, `${item.id}.mailsignature`), content)
    }
  }
  const saveManaged = async map => {
    await mkdir(dataDir, { recursive: true })
    await writeAtomic(join(dataDir, 'mail-signatures.json'), JSON.stringify(map, null, 2))
  }
  const report = items => items.map(({ profile, name, id, created }) => ({ profile, name, id, created }))

  let restarted = false
  if (plistChange && await sys.isMailRunning()) {
    if (!restart) {
      // Refresh only unchanged registrations. A cancelled restart must never claim a signature.
      const ready = plan.filter(item => !item.plistChange && managed[item.profile] === item.id)
      await writeFiles(ready)
      return {
        ok: false, needsRestart: true, error: 'Mail has to restart to add this signature.',
        installed: report(ready.map(item => ({ ...item, created: false }))),
        notDone: plan.filter(item => !ready.includes(item)).map(({ profile, name }) => ({ profile, name })),
        assignPending: mapChanged,
      }
    }
    try { await sys.quitMail() } catch { return quitReply }
    if (!(await waitForQuit(sys))) return quitReply
    restarted = true
  }

  try {
    await writeFiles(plan)
    if (plistChange) {
      const files = []
      if (allChanged) files.push(['local-AllSignatures.plist', localAll])
      if (mapChanged) files.push(['local-AccountsMap.plist', localMap])
      if (cloudChanged) files.push(['icloud-AllSignatures.plist', icloudAll])
      await backupPlists(dataDir, files)
      if (allChanged) await writeAtomic(localAll, plistXml(nextAll))
      if (cloudChanged) await writeAtomic(icloudAll, plistXml(nextCloud))
      if (mapChanged) await writeAtomic(localMap, plistXml(nextAccounts))
    }
    await saveManaged(nextManaged)
  } finally {
    if (restarted) await sys.openMail().catch(() => {})
  }
  return { ok: true, restarted, installed: report(plan), assigned }
}
