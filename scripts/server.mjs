// SigFree local server: serves the app and a small JSON API on 127.0.0.1 only.
import { createServer } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { readFile, writeFile, mkdtemp, mkdir, rm, rename, readdir, stat } from 'node:fs/promises'
import { resolve, extname, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { mailDirs, mailInfo, installMail, realSystem } from './mail-install.mjs'

const run = promisify(execFile)
const here = dirname(fileURLToPath(import.meta.url))
const VERSION = '2.0.0'
const maxImageBytes = 5 * 1024 * 1024
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.json': 'application/json',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
}

class Problem extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra }
}

// ---------- Small file helpers ----------

async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')) } catch { return fallback }
}

async function writeJson(file, data) {
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${randomUUID()}.tmp`
  try { await writeFile(temp, JSON.stringify(data)); await rename(temp, file) } catch (error) { await rm(temp, { force: true }); throw error }
}

// Runs jobs one after another so two saves never mix.
function queue() {
  let last = Promise.resolve()
  return job => { const next = last.then(job, job); last = next.catch(() => {}); return next }
}

async function readBody(req, limit, message) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Problem(413, message)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function readJsonBody(req, limit, message) {
  const text = (await readBody(req, limit * 4, message)).toString('utf8')
  if (text.length > limit) throw new Problem(413, message)
  try { return JSON.parse(text) } catch { throw new Problem(400, 'The page sent something SigFree could not read. Reload the page and try again.') }
}

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

// ---------- Picture sizes, read straight from the bytes ----------

export function imageExtension(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png'
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpg'
  if (/^GIF8[79]a$/.test(bytes.subarray(0, 6).toString())) return 'gif'
  throw new Error('Choose a PNG, JPG or GIF image.')
}

export function imageSize(bytes) {
  try {
    const kind = imageExtension(bytes)
    if (kind === 'png' && bytes.subarray(12, 16).toString() === 'IHDR') return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
    if (kind === 'gif' && bytes.length >= 10) return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) }
    if (kind === 'jpg') {
      let i = 2
      while (i + 9 < bytes.length) {
        if (bytes[i] !== 0xFF) { i++; continue }
        const marker = bytes[i + 1]
        if (marker === 0xFF) { i++; continue }
        if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { i += 2; continue }
        const length = bytes.readUInt16BE(i + 2)
        // SOF markers hold the size; C4, C8 and CC are other things that share the range.
        if (marker >= 0xC0 && marker <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(marker)) {
          return { width: bytes.readUInt16BE(i + 7), height: bytes.readUInt16BE(i + 5) }
        }
        if (length < 2) break
        i += 2 + length
      }
    }
  } catch { /* not a picture we know */ }
  return { width: 0, height: 0 }
}

// ---------- Home network guard for link checks ----------

const blocked = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) blocked.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]]) blocked.addSubnet(net, bits, 'ipv6')

/** The eight 16-bit groups of a valid IPv6 address (a dotted IPv4 tail and a %zone are allowed). */
function ipv6Groups(address) {
  let text = address.replace(/%.*$/, '')
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text)
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number)
    text = text.slice(0, dotted.index) + ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16)
  }
  const [head, tail] = text.split('::')
  const left = head ? head.split(':') : [], right = tail ? tail.split(':') : []
  const fill = tail === undefined ? [] : Array(8 - left.length - right.length).fill('0')
  return [...left, ...fill, ...right].map(group => parseInt(group, 16))
}

/** The IPv4 address an IPv6 address carries inside it (mapped, translated, compatible, NAT64 or 6to4), if any. */
function embeddedIPv4(address) {
  const g = ipv6Groups(address)
  const v4 = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`
  const zeros = (from, to) => g.slice(from, to).every(group => group === 0)
  if (zeros(0, 5) && (g[5] === 0 || g[5] === 0xffff)) return v4(g[6], g[7]) // ::a.b.c.d and ::ffff:a.b.c.d
  if (zeros(0, 4) && g[4] === 0xffff && g[5] === 0) return v4(g[6], g[7]) // ::ffff:0:a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b && zeros(2, 6)) return v4(g[6], g[7]) // NAT64 64:ff9b::a.b.c.d
  if (g[0] === 0x2002) return v4(g[1], g[2]) // 6to4 2002:aabb:ccdd::
  return ''
}

export function isPrivateAddress(address) {
  const family = isIP(address)
  if (!family) return true
  if (family === 4) return blocked.check(address, 'ipv4')
  const inner = embeddedIPv4(address)
  // A home network address hidden inside an IPv6 one is still a home network address.
  return (inner !== '' && blocked.check(inner, 'ipv4')) || blocked.check(address, 'ipv6')
}

const emptyCheck = { ok: false, status: 0, type: '', width: 0, height: 0, bytes: 0, error: '' }

export async function checkUrl(raw) {
  let url
  try { url = new URL(raw) } catch { return { ...emptyCheck, error: 'This is not a web link.' } }
  if (url.protocol !== 'https:') return { ...emptyCheck, error: 'Only https links work in email apps.' }
  const host = url.hostname.replace(/^\[|\]$/g, '')
  let addresses
  try { addresses = await lookup(host, { all: true }) } catch { return { ...emptyCheck, error: 'This web address could not be found.' } }
  if (!addresses.length || addresses.some(entry => isPrivateAddress(entry.address))) {
    return { ...emptyCheck, error: 'This link points inside your home network, so SigFree will not open it.' }
  }
  const chosen = addresses[0]
  return new Promise(done => {
    let finished = false
    const finish = value => { if (!finished) { finished = true; clearTimeout(timer); done(value) } }
    // The checked address is reused for the connection, so a second DNS answer cannot sneak in.
    const req = httpsRequest(url, {
      method: 'GET', headers: { 'User-Agent': 'SigFree link check', Accept: 'image/*' },
      lookup: (_host, options, callback) => options?.all ? callback(null, [chosen]) : callback(null, chosen.address, chosen.family),
    }, res => {
      const status = res.statusCode || 0
      const type = String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase()
      if (status >= 300 && status < 400) { res.destroy(); finish({ ...emptyCheck, status, type, error: 'This link sends you somewhere else. Use the final link.' }); return }
      const chunks = []
      let size = 0
      res.on('data', chunk => {
        size += chunk.length
        if (size > 6 * 1024 * 1024) { res.destroy(); finish({ ...emptyCheck, status, type, bytes: size, error: 'This picture is larger than 6 MB.' }); return }
        chunks.push(chunk)
      })
      res.on('end', () => {
        const bytes = Buffer.concat(chunks)
        const ok = status === 200 && ['image/png', 'image/jpeg', 'image/gif'].includes(type)
        const error = ok ? '' : status !== 200 ? `The link answered with error ${status}.` : 'This link is not a PNG, JPG or GIF picture.'
        finish({ ok, status, type, ...(ok ? imageSize(bytes) : { width: 0, height: 0 }), bytes: bytes.length, error })
      })
      res.on('error', () => finish({ ...emptyCheck, status, type, error: 'The picture stopped loading. Try again.' }))
    })
    const timer = setTimeout(() => { req.destroy(); finish({ ...emptyCheck, error: 'The link took too long to answer.' }) }, 8000)
    req.on('error', () => finish({ ...emptyCheck, error: 'The link could not be opened.' }))
    req.end()
  })
}

// ---------- GitHub, through the Mac's gh login ----------

function gh(args, input) {
  return new Promise((done, fail) => {
    const child = spawn('gh', args, { stdio: ['pipe', 'pipe', 'pipe'], timeout: 45000 })
    let output = '', error = ''
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => { error += chunk })
    child.on('error', () => fail(Object.assign(new Error('GitHub is not set up on this Mac. Install the GitHub app (gh) and sign in.'), { kind: 'missing' })))
    // A gh stopped by its time limit closes with no exit code (null), which is not a success.
    child.on('close', code => {
      if (code === 0) { done(output); return }
      const kind = /HTTP 404|Not Found/i.test(error) ? 'notfound' : /auth login|not logged|authentication/i.test(error) ? 'auth' : 'failed'
      fail(Object.assign(new Error(kind === 'auth' ? 'GitHub is signed out on this Mac. Run "gh auth login" in Terminal, then try again.' : 'GitHub did not answer. Check the internet and try again.'), { kind }))
    })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

async function ghJson(args, input) {
  const text = await gh(args, input)
  try { return JSON.parse(text) } catch { throw Object.assign(new Error('GitHub sent an answer SigFree could not read.'), { kind: 'failed' }) }
}

export function realGitHub() {
  return {
    async login() { return (await gh(['api', 'user', '--jq', '.login'])).trim() },
    async repo(name) {
      try { const data = await ghJson(['api', `repos/${name}`]); return { exists: true, public: !data.private } } catch (error) {
        if (error.kind === 'notfound') return { exists: false, public: false }
        throw error
      }
    },
    async createRepo(name) {
      await gh(['repo', 'create', name, '--public', '--description', 'Pictures for my email signature (SigFree)', '--add-readme'])
    },
    async fileCommit(name, path) {
      try { await ghJson(['api', `repos/${name}/contents/${path}`]) } catch (error) { if (error.kind === 'notfound') return null; throw error }
      const commits = await ghJson(['api', `repos/${name}/commits?path=${encodeURIComponent(path)}&per_page=1`])
      return commits[0]?.sha || null
    },
    async putFile(name, path, bytes) {
      const result = await ghJson(['api', `repos/${name}/contents/${path}`, '--method', 'PUT', '--input', '-'],
        JSON.stringify({ message: 'Add signature picture', content: bytes.toString('base64') }))
      return result.commit.sha
    },
    async fetch(url) {
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) })
      return { status: response.status, type: response.headers.get('content-type') || '', bytes: Buffer.from(await response.arrayBuffer()) }
    },
  }
}

// In-memory stand-in so tests never touch real GitHub.
export function fakeGitHub(login = 'tester') {
  const repos = new Map()
  const fake = {
    repos, commits: 0, jsdelivrDown: false, loggedIn: true,
    async login() {
      if (!fake.loggedIn) throw Object.assign(new Error('GitHub is signed out on this Mac. Run "gh auth login" in Terminal, then try again.'), { kind: 'auth' })
      return login
    },
    async repo(name) { const repo = repos.get(name); return { exists: Boolean(repo), public: Boolean(repo?.public) } },
    async createRepo(name) { if (!repos.has(name)) repos.set(name, { public: true, files: new Map() }) },
    async fileCommit(name, path) { return repos.get(name)?.files.get(path)?.sha || null },
    async putFile(name, path, bytes) {
      const repo = repos.get(name)
      if (!repo) throw Object.assign(new Error('missing'), { kind: 'notfound' })
      if (repo.files.has(path)) throw new Error('GitHub says this file already exists.')
      fake.commits++
      const sha = createHash('sha1').update(`${fake.commits}:${path}`).digest('hex')
      repo.files.set(path, { sha, bytes: Buffer.from(bytes) })
      return sha
    },
    async fetch(url) {
      const match = /^https:\/\/cdn\.jsdelivr\.net\/gh\/([^/]+\/[^@]+)@([0-9a-f]+)\/(.+)$/.exec(url)
        || /^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/([0-9a-f]+)\/(.+)$/.exec(url)
      const file = match && repos.get(match[1])?.files.get(match[3])
      if (!file || file.sha !== match[2] || (fake.jsdelivrDown && url.includes('jsdelivr'))) return { status: 404, type: 'text/plain', bytes: Buffer.from('Not found') }
      const type = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif' }[extname(match[3]).slice(1)]
      return { status: 200, type, bytes: file.bytes }
    },
  }
  return fake
}

// ---------- Settings ----------

const defaultSettings = { storageRepo: '', imageHost: 'jsdelivr', maxImagePx: 480 }

// Before uploads were named by their contents, the first starter signature used fixed links in the old picture
// storage (Gitandmaybehub/sigfree-assets, gone by November 2026). They map to the same pictures:
// The logo is verified. The original photo.jpg could not be proven, so never auto-substitute it.
const OLD_STARTER_PICTURES = {
  'logo.png': '23dcadb262359c189c69c44361beff89888d72b0f80208fca416840074c9c9f4.png',
  'logo-1788956271.png': '23dcadb262359c189c69c44361beff89888d72b0f80208fca416840074c9c9f4.png',
}
export function oldStarterPicture(url) {
  const match = /^https:\/\/(?:raw\.githubusercontent\.com\/Gitandmaybehub\/sigfree-assets\/main|cdn\.jsdelivr\.net\/gh\/Gitandmaybehub\/sigfree-assets@main)\/([\w.-]+)(?:[?#].*)?$/.exec(url)
  return (match && OLD_STARTER_PICTURES[match[1]]) || ''
}
/** Links into the old picture storage, which no longer exists. */
const DEAD_STORAGE = /\/sigfree-assets[/@]/

export function checkSettings(input, current = defaultSettings) {
  if (!isObject(input)) throw new Problem(400, 'Settings are not valid.')
  for (const key of Object.keys(input)) if (!(key in defaultSettings)) throw new Problem(400, `SigFree has no setting called "${key}".`)
  const next = { ...current, ...input }
  if (typeof next.storageRepo !== 'string' || (next.storageRepo && !/^[\w.-]+\/[\w.-]+$/.test(next.storageRepo))) {
    throw new Problem(400, 'Write the picture storage as owner/name, for example me/sigfree-pictures.')
  }
  if (!['jsdelivr', 'github'].includes(next.imageHost)) throw new Problem(400, 'Picture links must use jsdelivr or github.')
  if (!Number.isInteger(next.maxImagePx) || next.maxImagePx < 160 || next.maxImagePx > 960) throw new Problem(400, 'Largest picture size must be a whole number from 160 to 960.')
  return next
}

// ---------- Webmail signature (read by the browser add-on) ----------

const defaultSites = { gmail: false, outlook: false, icloud: true }

function webmailDefaults(saved) {
  const data = isObject(saved) ? saved : {}
  const profile = typeof data.profile === 'string' ? data.profile : ''
  return {
    html: typeof data.html === 'string' ? data.html : '',
    profile,
    updatedAt: Number(data.updatedAt) || 0,
    signatures: isObject(data.signatures) ? data.signatures : {},
    rules: Array.isArray(data.rules) ? data.rules : [],
    defaultProfile: typeof data.defaultProfile === 'string' ? data.defaultProfile : profile,
    sites: isObject(data.sites) ? { ...defaultSites, ...data.sites } : { ...defaultSites },
    replies: typeof data.replies === 'boolean' ? data.replies : true,
  }
}

export function checkWebmail(body) {
  const bad = message => new Problem(400, message)
  if (!isObject(body) || typeof body.html !== 'string' || typeof body.profile !== 'string') throw bad('The signature is missing. Reload SigFree and try again.')
  const saved = { html: body.html, profile: body.profile }
  if (body.signatures !== undefined) {
    if (!isObject(body.signatures)) throw bad('The signature list is not valid.')
    const entries = Object.entries(body.signatures)
    if (entries.length > 30) throw bad('SigFree can keep up to 30 signatures for webmail.')
    saved.signatures = {}
    for (const [key, value] of entries) {
      if (!key || key.length > 100 || !isObject(value) || typeof value.label !== 'string' || typeof value.html !== 'string'
        || (value.outlookHtml !== undefined && typeof value.outlookHtml !== 'string')) throw bad('One of the signatures is not valid.')
      saved.signatures[key] = { label: value.label, html: value.html, ...(value.outlookHtml !== undefined ? { outlookHtml: value.outlookHtml } : {}) }
    }
  }
  if (body.rules !== undefined) {
    if (!Array.isArray(body.rules) || body.rules.length > 60) throw bad('SigFree can keep up to 60 address rules.')
    saved.rules = body.rules.map(rule => {
      if (!isObject(rule) || typeof rule.address !== 'string' || typeof rule.profile !== 'string') throw bad('One of the address rules is not valid.')
      const address = rule.address.trim().toLowerCase()
      if (!address || address.length > 254) throw bad('One of the address rules has no address.')
      return { address, profile: rule.profile }
    })
  }
  if (body.defaultProfile !== undefined) {
    if (typeof body.defaultProfile !== 'string') throw bad('The default signature is not valid.')
    saved.defaultProfile = body.defaultProfile
  }
  if (body.sites !== undefined) {
    if (!isObject(body.sites) || ['gmail', 'outlook', 'icloud'].some(key => typeof body.sites[key] !== 'boolean')) throw bad('The webmail site choices are not valid.')
    saved.sites = { gmail: body.sites.gmail, outlook: body.sites.outlook, icloud: body.sites.icloud }
  }
  if (body.replies !== undefined) {
    if (typeof body.replies !== 'boolean') throw bad('The replies choice is not valid.')
    saved.replies = body.replies
  }
  return saved
}

// ---------- The app ----------

const localDate = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
const backupName = /^state-\d{4}-\d{2}-\d{2}\.json$/

export function createApp(options = {}) {
  const port = Number(options.port ?? process.env.PORT ?? 8793)
  const origin = `http://127.0.0.1:${port}`
  const dataDir = options.dataDir || process.env.SIGFREE_DATA || resolve(here, '../.local')
  const staticRoot = options.staticRoot || resolve(here, '../dist')
  const github = options.github || (process.env.SIGFREE_FAKE_GH === '1' ? fakeGitHub() : realGitHub())
  const sys = options.sys || realSystem
  const openAccess = options.openAccess
    || (() => run('/usr/bin/open', ['x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles'], { timeout: 10000 }))
  const getMailDirs = options.mailDirs ? async () => options.mailDirs : () => mailDirs()
  const check = options.checkUrl || checkUrl
  const addonFolder = resolve(here, '../extension')
  const revealAddon = options.revealAddon || (() => run('/usr/bin/open', [addonFolder], { timeout: 10000 }))
  const addonLatest = async () => String((await readJson(join(addonFolder, 'manifest.json'), {})).version || '')
  const file = name => join(dataDir, name)
  const saveQueue = queue()
  const mailQueue = queue()
  let addon = null
  let storageCache = null

  const settings = async () => {
    try { return checkSettings(await readJson(file('settings.json'), {}), defaultSettings) } catch { return { ...defaultSettings } }
  }

  // GitHub calls are slow, so the answer is kept for 60 seconds.
  async function storage(fresh = false) {
    if (!fresh && storageCache && Date.now() - storageCache.at < 60000) return storageCache.value
    const { storageRepo } = await settings()
    const value = { repo: storageRepo, ok: false, exists: false, public: false, login: '', error: '' }
    try {
      try { value.login = await github.login() } catch (error) { if (!storageRepo) throw error }
      if (!value.repo) value.repo = `${value.login}/sigfree-pictures`
      Object.assign(value, await github.repo(value.repo))
      value.ok = value.exists && value.public
      if (value.exists && !value.public) value.error = 'Picture storage is private. It must be public for email apps to load pictures.'
    } catch (error) { value.error = error.message }
    storageCache = { at: Date.now(), value }
    return value
  }

  async function setupStorage() {
    const current = await storage(true)
    if (!current.repo || (current.error && !current.exists && !current.login)) {
      throw new Problem(409, current.error || 'Sign in to GitHub on this Mac first.', { code: 'storage' })
    }
    if (current.exists && !current.public) {
      throw new Problem(409, 'Picture storage is private. It must be public for email apps to load pictures. Make it public on GitHub, then try again.', { code: 'storage' })
    }
    if (!current.exists) {
      try { await github.createRepo(current.repo) } catch (error) { throw new Problem(502, error.kind === 'auth' ? error.message : 'GitHub could not make the picture storage. Try again.') }
    }
    return storage(true)
  }

  const sips = args => run('/usr/bin/sips', args, { timeout: 15000 })

  async function upload(req, asked) {
    const { maxImagePx, imageHost } = await settings()
    // A banner asks for more than the Settings size: twice the signature width, at most 1440.
    const side = asked === null ? maxImagePx : Number(asked)
    if (!Number.isInteger(side) || side < 160 || side > 1440) throw new Problem(400, 'That picture size is not valid.')
    const place = await storage()
    if (!place.ok) {
      // A lookup error may just be a stale cache; ask once more before saying no.
      const again = place.error && !place.exists ? await storage(true) : place
      if (!again.ok) throw new Problem(409, again.exists ? again.error : 'Picture storage is not set up yet.', { code: 'storage' })
    }
    const repo = (await storage()).repo
    let bytes = await readBody(req, maxImageBytes, 'Picture is larger than 5 MB.')
    const work = await mkdtemp(resolve(tmpdir(), 'sigfree-'))
    try {
      if (bytes.subarray(4, 8).toString() === 'ftyp' && /^(heic|heix|hevc|hevx|mif1|msf1)$/.test(bytes.subarray(8, 12).toString())) {
        try {
          await writeFile(join(work, 'photo.heic'), bytes)
          await sips(['-s', 'format', 'jpeg', '-Z', String(Math.max(maxImagePx, side)), join(work, 'photo.heic'), '--out', join(work, 'photo.jpg')])
          bytes = await readFile(join(work, 'photo.jpg'))
        } catch { throw new Problem(400, 'Could not read this HEIC picture. Export it as JPG and try again.') }
      }
      let extension
      try { extension = imageExtension(bytes) } catch (error) { throw new Problem(400, error.message) }
      let width, height
      try {
        const source = join(work, `image.${extension}`)
        await writeFile(source, bytes)
        await sips(['-s', 'format', 'png', '-Z', '480', source, '--out', join(work, 'decoded.png')])
        if ((await readFile(join(work, 'decoded.png'))).length < 32) throw new Error('empty')
        const { stdout } = await sips(['-g', 'pixelWidth', '-g', 'pixelHeight', source])
        width = Number(/pixelWidth:\s*(\d+)/.exec(stdout)?.[1])
        height = Number(/pixelHeight:\s*(\d+)/.exec(stdout)?.[1])
        if (!width || !height) throw new Error('no size')
      } catch { throw new Problem(400, 'This picture is damaged or cannot be read. Choose another image.') }

      // Names come from the picture itself and are never overwritten, so a sent email keeps its picture.
      const path = `uploads/${createHash('sha256').update(bytes).digest('hex')}.${extension}`
      let sha
      try { sha = await github.fileCommit(repo, path) } catch (error) { throw new Problem(502, error.message) }
      if (!sha) {
        try { sha = await github.putFile(repo, path, bytes) } catch (error) {
          // Another upload may have added the same picture a moment ago.
          sha = await github.fileCommit(repo, path).catch(() => null)
          if (!sha) throw new Problem(502, error.kind === 'auth' ? error.message : 'The picture could not be saved to GitHub. Your previous picture is unchanged. Try again.')
        }
      }
      const raw = linkFor(repo, sha, path, 'github')
      const links = imageHost === 'jsdelivr' ? [linkFor(repo, sha, path, 'jsdelivr'), raw] : [raw]
      for (const url of links) {
        try {
          const got = await github.fetch(url)
          if (got.status === 200 && String(got.type).startsWith('image/') && got.bytes.equals(bytes)) return { url, width, height, bytes: bytes.length }
        } catch { /* try the next link */ }
      }
      throw new Problem(502, 'Picture saved, but it is not readable online yet. Wait a minute and upload it again.')
    } finally { await rm(work, { recursive: true, force: true }) }
  }

  const linkFor = (repo, sha, path, imageHost) => imageHost === 'jsdelivr'
    ? `https://cdn.jsdelivr.net/gh/${repo}@${sha}/${path}` : `https://raw.githubusercontent.com/${repo}/${sha}/${path}`

  // Pictures are named by their content, so a dead link from old storage can point at the same file
  // in the new storage. .local/repairs.json can also send one old file name to another file.
  async function repairUrls(urls) {
    const place = await storage()
    if (!place.ok) return {}
    const { imageHost } = await settings()
    const manual = await readJson(file('repairs.json'), {})
    const map = {}
    for (const raw of urls) {
      const own = /\/uploads\/([0-9a-f]{64}\.(?:png|jpg|gif))(?:[?#].*)?$/.exec(raw)?.[1] || oldStarterPicture(raw)
      if (!own || raw.includes(`/${place.repo}@`) || raw.includes(`/${place.repo}/`)) continue
      const wanted = [own, typeof manual[own] === 'string' ? manual[own] : ''].filter(name => /^[0-9a-f]{64}\.(?:png|jpg|gif)$/.test(name))
      for (const name of wanted) {
        const sha = await github.fileCommit(place.repo, `uploads/${name}`).catch(() => null)
        if (sha) { map[raw] = linkFor(place.repo, sha, `uploads/${name}`, imageHost); break }
      }
    }
    return map
  }

  // The add-on copy never keeps a link into the old storage when the new storage has the same picture,
  // whichever page or version saves it.
  async function repairWebmailPictures(saved) {
    const items = Object.values(saved.signatures || {})
    const htmls = [saved.html, ...items.flatMap(item => [item.html, item.outlookHtml || ''])]
    const dead = [...new Set(htmls.flatMap(html => [...html.matchAll(/<img\b[^>]*?\ssrc="([^"]+)"/gi)].map(found => found[1])))]
      .filter(url => DEAD_STORAGE.test(url))
    if (!dead.length) return
    const map = await repairUrls(dead.slice(0, 40)).catch(() => ({}))
    if (!Object.keys(map).length) return
    const swap = html => html.replace(/(<img\b[^>]*?\ssrc=")([^"]+)(")/gi, (all, start, url, end) => (map[url] ? start + map[url] + end : all))
    saved.html = swap(saved.html)
    for (const item of items) {
      item.html = swap(item.html)
      if (item.outlookHtml) item.outlookHtml = swap(item.outlookHtml)
    }
  }

  async function saveState(state, expected) {
    const previous = await readJson(file('state.json'), null)
    const stamp = Number(previous?.savedAt) || 0
    if (expected !== undefined && expected !== stamp) throw new Problem(409, 'A newer copy was saved on this Mac. Your changes are still in this browser. Save a backup file in Settings before restoring the newer copy.')
    const data = { state, savedAt: Math.max(Date.now(), stamp + 1) }
    await writeJson(file('state.json'), data)
    const folder = file('backups')
    await writeJson(join(folder, `state-${localDate()}.json`), data)
    const names = (await readdir(folder)).filter(name => backupName.test(name)).sort().reverse()
    for (const old of names.slice(30)) await rm(join(folder, old), { force: true })
    return { savedAt: data.savedAt }
  }

  async function listBackups() {
    const folder = file('backups')
    let names
    try { names = (await readdir(folder)).filter(name => backupName.test(name)).sort().reverse() } catch { return [] }
    const list = []
    for (const name of names) {
      try {
        const info = await stat(join(folder, name))
        const data = await readJson(join(folder, name), {})
        list.push({ name, savedAt: Number(data.savedAt) || 0, bytes: info.size })
      } catch { /* skip a file that cannot be read */ }
    }
    return list
  }

  async function handle(req, res, url) {
    const path = url.pathname
    const reply = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }
    const isWrite = !['GET', 'HEAD'].includes(req.method)
    const fromPage = req.headers.origin === origin && req.headers['x-sigfree-upload'] === '1'
    const allow = (...methods) => { if (!methods.includes(req.method)) throw new Problem(405, `Use ${methods.join(' or ')}.`) }

    if (path.startsWith('/api/')) {
      if (isWrite && !fromPage) throw new Problem(403, 'Open SigFree on this Mac to make changes.')

      if (path === '/api/status') {
        allow('GET')
        const place = await storage()
        const mail = await mailInfo({ dirs: await getMailDirs(), dataDir, sys })
          .catch(() => ({ available: false, access: 'missing', running: false, accounts: [], signatures: [] }))
        const state = await readJson(file('state.json'), {})
        addon ??= await readJson(file('addon.json'), { lastSeen: 0, version: '' })
        return reply(200, {
          version: VERSION, storage: place, mail,
          addon: { lastSeen: Number(addon.lastSeen) || 0, version: String(addon.version || ''), latest: await addonLatest(), folder: addonFolder },
          state: { savedAt: Number(state?.savedAt) || 0 },
        })
      }
      if (path === '/api/settings') {
        allow('GET', 'PUT')
        if (req.method === 'GET') return reply(200, await settings())
        const next = checkSettings(await readJsonBody(req, 10000, 'Settings are too large.'), await settings())
        await saveQueue(() => writeJson(file('settings.json'), next))
        storageCache = null
        return reply(200, next)
      }
      if (path === '/api/storage/setup') { allow('POST'); return reply(200, await setupStorage()) }
      if (path === '/api/images') {
        allow('POST')
        if (Number(req.headers['content-length']) > maxImageBytes) throw new Problem(413, 'Picture is larger than 5 MB.')
        return reply(200, await upload(req, url.searchParams.get('max')))
      }
      if (path === '/api/webmail-signature') {
        allow('GET', 'PUT')
        if (req.method === 'GET') {
          const version = req.headers['x-sigfree-addon']
          if (typeof version === 'string' && version) {
            // The add-on checks in here. This is the only write a caller other than the page can cause.
            addon = { lastSeen: Date.now(), version: version.replace(/[^\w.+-]/g, '').slice(0, 40) }
            await saveQueue(() => writeJson(file('addon.json'), addon)).catch(() => {})
          }
          return reply(200, webmailDefaults(await readJson(file('webmail-signature.json'), {})))
        }
        const body = await readJsonBody(req, 600000, 'The signature is too large. Use smaller or fewer pictures.')
        const saved = checkWebmail(body)
        await repairWebmailPictures(saved)
        return reply(200, await saveQueue(async () => {
          const previous = await readJson(file('webmail-signature.json'), {})
          const stamp = Number(previous?.updatedAt) || 0
          if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== stamp) throw new Problem(409, 'Another window changed the add-on. Try again to use its latest copy.')
          const next = { ...saved, updatedAt: Math.max(Date.now(), stamp + 1) }
          await writeJson(file('webmail-signature.json'), next)
          return webmailDefaults(next)
        }))
      }
      if (path === '/api/state') {
        allow('GET', 'PUT')
        if (req.method === 'GET') {
          const data = await readJson(file('state.json'), null)
          return reply(200, isObject(data) && 'state' in data ? { state: data.state, savedAt: Number(data.savedAt) || 0 } : { state: null, savedAt: 0 })
        }
        const body = await readJsonBody(req, 6 * 1024 * 1024, 'Your saved work is larger than 6 MB. Remove some pictures saved inside it.')
        if (!isObject(body) || !isObject(body.state)) throw new Problem(400, 'There was nothing to save. Reload SigFree and try again.')
        return reply(200, await saveQueue(() => saveState(body.state, body.expectedSavedAt)))
      }
      if (path === '/api/backups') { allow('GET'); return reply(200, await listBackups()) }
      if (path.startsWith('/api/backups/')) {
        allow('GET')
        let name = ''
        try { name = decodeURIComponent(path.slice('/api/backups/'.length)) } catch { /* bad name */ }
        if (!backupName.test(name)) throw new Problem(400, 'That backup name is not valid.')
        const data = await readJson(join(file('backups'), name), null)
        if (!isObject(data)) throw new Problem(404, 'That backup was not found.')
        return reply(200, { state: data.state ?? null, savedAt: Number(data.savedAt) || 0 })
      }
      if (path === '/api/check-urls') {
        allow('POST')
        const body = await readJsonBody(req, 200000, 'Too many links to check.')
        if (!isObject(body) || !Array.isArray(body.urls) || body.urls.length > 40 || body.urls.some(item => typeof item !== 'string' || item.length > 4000)) {
          throw new Problem(400, 'Send up to 40 links to check.')
        }
        const unique = [...new Set(body.urls)]
        const checked = await Promise.all(unique.map(item => check(item)))
        return reply(200, { results: Object.fromEntries(unique.map((item, index) => [item, checked[index]])) })
      }
      if (path === '/api/repair-urls') {
        allow('POST')
        const body = await readJsonBody(req, 200000, 'Too many links to repair.')
        if (!isObject(body) || !Array.isArray(body.urls) || body.urls.length > 40 || body.urls.some(item => typeof item !== 'string' || item.length > 4000)) {
          throw new Problem(400, 'Send up to 40 links to repair.')
        }
        return reply(200, { map: await repairUrls([...new Set(body.urls)]) })
      }
      if (path === '/api/mail/install') {
        allow('POST')
        const body = await readJsonBody(req, 4 * 1024 * 1024, 'These signatures are too large to install.')
        if (!isObject(body)) throw new Problem(400, 'Choose a signature to install.')
        const result = await mailQueue(async () => {
          try {
            return await installMail({ dirs: await getMailDirs(), dataDir, signatures: body.signatures ?? [], assign: body.assign, restart: body.restart === true, sys })
          } catch (error) {
            if (error.code) { console.error(error); throw new Problem(500, 'Mail\'s signature folder could not be changed. Try again.') }
            throw new Problem(400, error.message)
          }
        })
        return reply(result.ok ? 200 : result.code === 'access' ? 403 : result.code === 'missing' ? 404 : 409, result)
      }
      if (path === '/api/addon/reveal') {
        allow('POST')
        try { await revealAddon() } catch { throw new Problem(500, `Could not open the add-on folder. It is at ${addonFolder}.`) }
        return reply(200, { ok: true, folder: addonFolder })
      }
      if (path === '/api/mail/open-access') {
        allow('POST')
        try { await openAccess() } catch { throw new Problem(500, 'Could not open System Settings. Open it, then Privacy and Security, then Full Disk Access.') }
        return reply(200, { ok: true })
      }
      throw new Problem(404, 'Not found.')
    }

    if (isWrite) throw new Problem(405, 'Method not allowed.')
    let name
    try { name = decodeURIComponent(path) } catch { throw new Problem(400, 'Bad address.') }
    const target = resolve(staticRoot, name === '/' ? 'index.html' : `.${name}`)
    if (!target.startsWith(staticRoot + '/')) throw new Problem(403, 'Not allowed.')
    let content
    try { content = await readFile(target) } catch { throw new Problem(404, 'Not found.') }
    res.writeHead(200, { 'Content-Type': mime[extname(target).toLowerCase()] || 'application/octet-stream' })
    res.end(req.method === 'HEAD' ? undefined : content)
  }

  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-store')
    const fail = (status, data) => {
      if (res.headersSent) { res.end(); return }
      res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data))
    }
    if (req.headers.host !== `127.0.0.1:${port}`) { fail(403, { error: 'Local access only.' }); return }
    let url
    try { url = new URL(req.url, origin) } catch { fail(400, { error: 'Bad address.' }); return }
    try { await handle(req, res, url) } catch (error) {
      if (error instanceof Problem) fail(error.status, { error: error.message, ...error.extra })
      else { console.error(error); fail(500, { error: 'Something went wrong in SigFree. Try again.' }) }
    }
  })
  return { server, port, origin, github, dataDir }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = createApp()
  app.server.listen(app.port, '127.0.0.1', () => console.log(`SigFree: ${app.origin}`))
}
