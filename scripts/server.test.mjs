// Server tests. Own server on a free port, temp folders, fake GitHub, fake Mail. Nothing real is touched.
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { createServer as createHttpServer, request } from 'node:http'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { deflateSync, crc32 } from 'node:zlib'
import { execFileSync } from 'node:child_process'

const root = await mkdtemp(join(tmpdir(), 'sigfree-server-test-'))
const dataDir = join(root, 'data'), local = join(root, 'mail'), cloud = join(root, 'cloud'), web = join(root, 'dist')
process.env.SIGFREE_DATA = dataDir
process.env.SIGFREE_MAIL_DIR = local
process.env.SIGFREE_MAIL_ICLOUD_DIR = cloud
process.env.SIGFREE_FAKE_GH = '1'
const { createApp, imageExtension, imageSize, isPrivateAddress, checkUrl, realGitHub } = await import('./server.mjs')
const { plistXml, readPlist, htmlHash } = await import('./mail-install.mjs')

const freePort = () => new Promise(done => { const probe = createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => done(port)) }) })

// Tiny real pictures made in memory.
function png(width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(12 + data.length)
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), 8 + data.length)
    return out
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2
  const rows = Buffer.alloc((width * 3 + 1) * height, 0x80)
  for (let y = 0; y < height; y++) rows[y * (width * 3 + 1)] = 0
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}
const gif = Buffer.concat([Buffer.from('GIF89a'), Buffer.from([7, 0, 5, 0, 0, 0, 0]), Buffer.from([0x3B])])
const jpeg = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x04, 0x00, 0x00, 0xFF, 0xDB, 0x00, 0x03, 0x00,
  0xFF, 0xC0, 0x00, 0x0B, 0x08, 0x00, 0x21, 0x00, 0x2C, 0x01, 0x01, 0x11, 0x00, 0xFF, 0xD9])

let failed = false
const servers = []
try {
  // Pure helpers.
  assert.equal(imageExtension(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), 'png')
  assert.equal(imageExtension(Buffer.from([255, 216, 255, 224])), 'jpg')
  assert.equal(imageExtension(Buffer.from('GIF89a')), 'gif')
  for (const value of ['', '<svg onload=alert(1)>', '<html>']) assert.throws(() => imageExtension(Buffer.from(value)))
  assert.deepEqual(imageSize(png(3, 2)), { width: 3, height: 2 })
  assert.deepEqual(imageSize(gif), { width: 7, height: 5 })
  assert.deepEqual(imageSize(jpeg), { width: 44, height: 33 })
  assert.deepEqual(imageSize(Buffer.from('nope')), { width: 0, height: 0 })
  for (const address of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.1.1', '::1', 'fe80::1', 'fd00::5', '::ffff:192.168.0.1', '0.0.0.0', '100.100.1.1']) {
    assert.equal(isPrivateAddress(address), true, address)
  }
  for (const address of ['8.8.8.8', '140.82.112.3', '2606:4700::1111']) assert.equal(isPrivateAddress(address), false, address)
  // Home network addresses hidden inside IPv6 ones (mapped, translated, compatible, NAT64, RFC 8215, Teredo, 6to4) and old site-local.
  for (const address of ['::ffff:7f00:1', '::ffff:0:7f00:1', '::ffff:0:127.0.0.1', '::127.0.0.1', '::7f00:1', '64:ff9b::7f00:1',
    '64:ff9b::a00:1', '64:ff9b::192.168.1.1', '64:ff9b:1::1', '64:ff9b:1::7f00:1', '2001:0000:4136:e378:8000:63bf:3fff:fdd2', '2001::1',
    '2002:7f00:1::1', '2002:c0a8:101::1', 'fec0::1', 'fe80::1%en0']) {
    assert.equal(isPrivateAddress(address), true, address)
  }
  for (const address of ['::ffff:8.8.8.8', '::808:808', '64:ff9b::808:808', '2002:808:808::1', '2001:4860:4860::8888']) {
    assert.equal(isPrivateAddress(address), false, address)
  }
  assert.match((await checkUrl('http://example.com/a.png')).error, /https/)
  assert.match((await checkUrl('ftp://example.com/a.png')).error, /https/)
  assert.match((await checkUrl('https://user:pass@example.com/a.png')).error, /username or password/)
  assert.match((await checkUrl('https://user@example.com/a.png')).error, /username or password/)

  // The GitHub helper, with a stand-in gh on PATH (never the real one). A gh stopped part way, as its
  // time limit does, must count as a failure, not as an answer.
  const fakeBin = join(root, 'bin')
  await mkdir(fakeBin, { recursive: true })
  await writeFile(join(fakeBin, 'gh'), [
    '#!/bin/sh',
    'case "$FAKE_GH_MODE" in',
    "  ok) printf 'tester\\n' ;;",
    "  missing) echo 'HTTP 404: Not Found' >&2; exit 1 ;;",
    "  *) printf 'partial'; kill -TERM $$ ;;",
    'esac',
  ].join('\n'), { mode: 0o755 })
  const realPath = process.env.PATH
  process.env.PATH = `${fakeBin}:/usr/bin:/bin`
  try {
    const gh = realGitHub()
    process.env.FAKE_GH_MODE = 'ok'
    assert.equal(await gh.login(), 'tester')
    process.env.FAKE_GH_MODE = 'missing'
    assert.deepEqual(await gh.repo('me/sigfree-pictures'), { exists: false, public: false })
    process.env.FAKE_GH_MODE = 'stopped'
    await assert.rejects(gh.login(), /GitHub did not answer/, 'a stopped gh is not a login')
    await assert.rejects(gh.createRepo('me/sigfree-pictures'), /GitHub did not answer/, 'a stopped gh did not make the storage')
    await assert.rejects(gh.createRepo('--template=foo/bar'), /Invalid storage repository name/, 'flag-like repo name refused before spawning gh')
    await assert.rejects(gh.createRepo('../users'), /Invalid storage repository name/, 'traversal repo name refused before spawning gh')
  } finally {
    process.env.PATH = realPath
    delete process.env.FAKE_GH_MODE
  }

  // Temp folders: a built page and a fake Mail folder.
  await mkdir(web, { recursive: true })
  await writeFile(join(web, 'index.html'), '<!doctype html><title>SigFree</title>')
  await writeFile(join(web, 'site.webmanifest'), '{}')
  await mkdir(local, { recursive: true })
  await mkdir(cloud, { recursive: true })
  await writeFile(join(local, 'AllSignatures.plist'), plistXml([{ SignatureIsRich: true, SignatureName: 'SigFree', SignatureUniqueId: 'OLD-SIG' }]))
  await writeFile(join(local, 'AccountsMap.plist'), plistXml({ 'ACC-1': { AccountURL: 'imap://me%40example.com/', Signatures: ['OLD-SIG', 'FOREIGN'] } }))
  await writeFile(join(cloud, 'AllSignatures.plist'), plistXml([{ SignatureIsRich: true, SignatureName: 'SigFree', SignatureUniqueId: 'OLD-SIG' }]))

  const mailCalls = []
  const sys = {
    running: false,
    async isMailRunning() { return this.running },
    async quitMail() { mailCalls.push('quit'); this.running = false },
    async openMail() { mailCalls.push('open'); this.running = true },
  }
  let accessOpened = 0
  const port = await freePort()
  let addonRevealed = 0
  const app = createApp({ port, staticRoot: web, sys, openAccess: async () => { accessOpened++ }, revealAddon: async () => { addonRevealed++ }, mailDirs: { local, icloud: cloud } })
  servers.push(app.server)
  await new Promise(done => app.server.listen(port, '127.0.0.1', done))
  const url = app.origin
  const fake = app.github
  assert.equal(app.dataDir, dataDir)
  assert.ok(fake.repos instanceof Map, 'fake GitHub is in use')

  const page = { Origin: url, 'X-Sigfree-Upload': '1' }
  const api = async (path, { method = 'GET', body, headers = page } = {}) => {
    const json = body !== undefined && !Buffer.isBuffer(body)
    const response = await fetch(url + path, { method, headers: { ...headers, ...(json ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : json ? JSON.stringify(body) : body })
    const text = await response.text()
    let data
    try { data = JSON.parse(text) } catch { data = text }
    return { status: response.status, data, headers: response.headers }
  }

  // Static files and headers.
  const home = await fetch(url)
  assert.equal(home.status, 200)
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(home.headers.get('cache-control'), 'no-store')
  assert.match(home.headers.get('content-type'), /text\/html/)
  assert.equal((await fetch(url + '/site.webmanifest')).headers.get('content-type'), 'application/manifest+json')
  assert.equal((await fetch(url + '/missing')).status, 404)

  // Guards: wrong Host, bad Origin, missing header, on every write route.
  const wrongHost = await new Promise(done => {
    request({ host: '127.0.0.1', port, path: '/api/status', headers: { Host: `localhost:${port}` } }, res => { res.resume(); done(res.statusCode) }).end()
  })
  assert.equal(wrongHost, 403, 'wrong Host refused')
  const writes = [['PUT', '/api/settings'], ['POST', '/api/storage/setup'], ['POST', '/api/images'], ['PUT', '/api/webmail-signature'],
    ['PUT', '/api/state'], ['POST', '/api/check-urls'], ['POST', '/api/repair-urls'], ['POST', '/api/mail/install'], ['POST', '/api/mail/open-access'], ['POST', '/api/addon/reveal']]
  for (const [method, path] of writes) {
    assert.equal((await api(path, { method, body: {}, headers: {} })).status, 403, `${path} with no headers`)
    assert.equal((await api(path, { method, body: {}, headers: { Origin: 'https://evil.test', 'X-Sigfree-Upload': '1' } })).status, 403, `${path} bad Origin`)
    assert.equal((await api(path, { method, body: {}, headers: { Origin: url } })).status, 403, `${path} missing header`)
  }
  assert.equal(accessOpened, 0)
  assert.equal((await api('/api/webmail-signature')).headers.get('access-control-allow-origin'), null, 'no CORS header')

  // Settings.
  assert.deepEqual((await api('/api/settings')).data, { storageRepo: '', imageHost: 'jsdelivr', maxImagePx: 480 })
  for (const bad of [{ storageRepo: 'no-slash' }, { storageRepo: 'a/b/c' }, { storageRepo: 'a b/c' },
    { storageRepo: '--template=foo/bar' }, { storageRepo: '../users' }, { storageRepo: './users' },
    { storageRepo: '-owner/repo' }, { storageRepo: 'owner/-repo' }, { storageRepo: 'owner/.' }, { storageRepo: 'owner/..' },
    { imageHost: 'imgur' }, { maxImagePx: 100 },
    { maxImagePx: 961 }, { maxImagePx: 300.5 }, { maxImagePx: '480' }, { other: 1 }, []]) {
    assert.equal((await api('/api/settings', { method: 'PUT', body: bad })).status, 400, JSON.stringify(bad))
  }
  assert.deepEqual((await api('/api/settings', { method: 'PUT', body: { maxImagePx: 640 } })).data, { storageRepo: '', imageHost: 'jsdelivr', maxImagePx: 640 })
  assert.equal(JSON.parse(await readFile(join(dataDir, 'settings.json'), 'utf8')).maxImagePx, 640)

  // Status before picture storage exists.
  let status = (await api('/api/status')).data
  assert.equal(status.version, '2.0.0')
  assert.deepEqual(status.storage, { repo: 'tester/sigfree-pictures', ok: false, exists: false, public: false, login: 'tester', error: '' })
  assert.equal(status.mail.available, true)
  assert.equal(status.mail.access, 'ok')
  assert.deepEqual(status.mail.accounts, [{ id: 'ACC-1', email: 'me@example.com', ids: ['ACC-1'], profile: '', signatures: ['OLD-SIG', 'FOREIGN'] }])
  assert.deepEqual(status.mail.signatures, [{ id: 'OLD-SIG', name: 'SigFree', profile: '', hash: '' }])
  assert.equal(status.addon.lastSeen, 0)
  assert.equal(status.addon.version, '')
  assert.deepEqual(status.state, { savedAt: 0 })

  // Upload with no storage gives 409 with the setup code.
  const picture = png(4, 3)
  let upload = await api('/api/images', { method: 'POST', body: picture })
  assert.equal(upload.status, 409)
  assert.deepEqual(upload.data, { error: 'Picture storage is not set up yet.', code: 'storage' })

  // Setup creates the repo.
  const setup = await api('/api/storage/setup', { method: 'POST' })
  assert.equal(setup.status, 200)
  assert.equal(setup.data.ok, true)
  assert.equal(setup.data.public, true)
  assert.ok(fake.repos.has('tester/sigfree-pictures'))

  // Upload, then the same bytes again: same link, no second commit.
  upload = await api('/api/images', { method: 'POST', body: picture })
  assert.equal(upload.status, 200, JSON.stringify(upload.data))
  assert.match(upload.data.url, /^https:\/\/cdn\.jsdelivr\.net\/gh\/tester\/sigfree-pictures@[0-9a-f]{40}\/uploads\/[0-9a-f]{64}\.png$/)
  assert.deepEqual([upload.data.width, upload.data.height, upload.data.bytes], [4, 3, picture.length])
  assert.equal(fake.commits, 1)
  const again = await api('/api/images', { method: 'POST', body: picture })
  assert.equal(again.data.url, upload.data.url)
  assert.equal(fake.commits, 1)

  // Bad pictures are refused.
  for (const body of [Buffer.from('<svg/>'), Buffer.from('GIF89a'), Buffer.from([255, 216, 255, 224])]) {
    assert.equal((await api('/api/images', { method: 'POST', body })).status, 400)
  }

  // A HEIC photo shrinks to the Settings size. A banner asks for more, because it is as wide as the signature.
  const heicFile = join(root, 'wide.heic')
  await writeFile(join(root, 'wide.png'), png(1500, 300))
  execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', join(root, 'wide.png'), '--out', heicFile], { stdio: 'ignore' })
  const heic = await readFile(heicFile)
  const shrunk = (await api('/api/images', { method: 'POST', body: heic })).data
  const banner = (await api('/api/images?max=1040', { method: 'POST', body: heic })).data
  assert.deepEqual([shrunk.width, shrunk.height], [640, 128])
  assert.deepEqual([banner.width, banner.height], [1040, 208])
  assert.equal((await api('/api/images?max=99999', { method: 'POST', body: heic })).status, 400)

  // jsdelivr down: falls back to the raw GitHub link.
  fake.jsdelivrDown = true
  const second = await api('/api/images', { method: 'POST', body: png(5, 5) })
  assert.match(second.data.url, /^https:\/\/raw\.githubusercontent\.com\/tester\/sigfree-pictures\/[0-9a-f]{40}\/uploads\/[0-9a-f]{64}\.png$/)
  fake.jsdelivrDown = false

  // GitHub host setting gives raw links with the same pinned commit.
  await api('/api/settings', { method: 'PUT', body: { imageHost: 'github' } })
  const rawLink = await api('/api/images', { method: 'POST', body: picture })
  const sha = /@([0-9a-f]{40})\//.exec(upload.data.url)[1]
  assert.equal(rawLink.data.url, upload.data.url.replace(`https://cdn.jsdelivr.net/gh/tester/sigfree-pictures@${sha}/`, `https://raw.githubusercontent.com/tester/sigfree-pictures/${sha}/`))

  // A private repo is reported and never changed.
  fake.repos.set('tester/private-pics', { public: false, files: new Map() })
  await api('/api/settings', { method: 'PUT', body: { storageRepo: 'tester/private-pics' } })
  const privateSetup = await api('/api/storage/setup', { method: 'POST' })
  assert.equal(privateSetup.status, 409)
  assert.match(privateSetup.data.error, /must be public/)
  assert.equal(fake.repos.get('tester/private-pics').public, false)
  assert.equal((await api('/api/images', { method: 'POST', body: picture })).status, 409)

  // Signed out of GitHub: plain error in status.
  fake.loggedIn = false
  await api('/api/settings', { method: 'PUT', body: { storageRepo: '' } })
  status = (await api('/api/status')).data
  assert.equal(status.storage.ok, false)
  assert.match(status.storage.error, /gh auth login/)
  fake.loggedIn = true

  // Webmail signature: defaults, old add-on shape, validation, check-in.
  let webmail = (await api('/api/webmail-signature')).data
  assert.deepEqual(webmail, { html: '', profile: '', updatedAt: 0, signatures: {}, rules: [], defaultProfile: '', sites: { gmail: false, outlook: false, icloud: true }, replies: true })
  assert.equal((await api('/api/webmail-signature', { method: 'PUT', body: { html: '<b>hi</b>', profile: 'work' } })).status, 200)
  webmail = (await api('/api/webmail-signature')).data
  assert.equal(webmail.html, '<b>hi</b>')
  assert.equal(webmail.defaultProfile, 'work')
  assert.ok(webmail.updatedAt > 0)
  const full = await api('/api/webmail-signature', { method: 'PUT', body: {
    html: 'a', profile: 'work', signatures: { work: { label: 'Work', html: 'a', outlookHtml: 'b' } },
    rules: [{ address: '  Me@Example.COM ', profile: 'work' }], defaultProfile: 'work', sites: { gmail: true, outlook: false, icloud: true }, replies: false } })
  assert.equal(full.status, 200)
  assert.deepEqual(full.data.rules, [{ address: 'me@example.com', profile: 'work' }])
  assert.equal(full.data.replies, false)
  for (const bad of [{ html: 1, profile: 'x' }, { html: 'a', profile: 'x', rules: 'no' }, { html: 'a', profile: 'x', sites: { gmail: 'yes' } },
    { html: 'a', profile: 'x', signatures: Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`p${i}`, { label: 'l', html: 'h' }])) },
    { html: 'a', profile: 'x', rules: Array.from({ length: 61 }, () => ({ address: 'a@b.c', profile: 'x' })) },
    { html: 'x'.repeat(600001), profile: 'x' }]) {
    const result = await api('/api/webmail-signature', { method: 'PUT', body: bad })
    assert.ok([400, 413].includes(result.status), JSON.stringify(bad).slice(0, 60))
  }
  const checkIn = await api('/api/webmail-signature', { headers: { 'X-Sigfree-Addon': '1.2.0' } })
  assert.equal(checkIn.data.html, 'a')
  status = (await api('/api/status')).data
  assert.equal(status.addon.version, '1.2.0')
  assert.ok(status.addon.lastSeen > 0)
  assert.equal(JSON.parse(await readFile(join(dataDir, 'addon.json'), 'utf8')).version, '1.2.0')

  // State safety copy and backups.
  assert.deepEqual((await api('/api/state')).data, { state: null, savedAt: 0 })
  await mkdir(join(dataDir, 'backups'), { recursive: true })
  for (let day = 1; day <= 35; day++) {
    const name = day <= 31 ? `state-2020-01-${String(day).padStart(2, '0')}.json` : `state-2020-02-0${day - 31}.json`
    await writeFile(join(dataDir, 'backups', name), JSON.stringify({ state: { day }, savedAt: day }))
  }
  assert.equal((await api('/api/state', { method: 'PUT', body: { state: 'not an object' } })).status, 400)
  const saved = await api('/api/state', { method: 'PUT', body: { state: { profiles: ['work'] } } })
  assert.equal(saved.status, 200)
  assert.ok(saved.data.savedAt > 0)
  assert.deepEqual((await api('/api/state')).data, { state: { profiles: ['work'] }, savedAt: saved.data.savedAt })
  const backups = (await api('/api/backups')).data
  assert.equal(backups.length, 30)
  const today = new Date()
  const todayName = `state-${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}.json`
  assert.equal(backups[0].name, todayName)
  assert.ok(backups[0].bytes > 0)
  assert.ok(!backups.some(entry => entry.name === 'state-2020-01-06.json'), 'oldest pruned')
  assert.equal((await readdir(join(dataDir, 'backups'))).length, 30)
  assert.deepEqual((await api(`/api/backups/${todayName}`)).data, { state: { profiles: ['work'] }, savedAt: saved.data.savedAt })
  assert.equal((await api('/api/backups/..%2Fstate.json')).status, 400)
  assert.equal((await api('/api/backups/state-1999-01-01.json')).status, 404)
  assert.equal((await api('/api/state', { method: 'PUT', body: { state: { big: 'x'.repeat(6 * 1024 * 1024) } } })).status, 413)
  assert.equal((await api('/api/status')).data.state.savedAt, saved.data.savedAt)

  // Link checks refuse http and home network addresses, including this test's own server.
  const probe = createHttpServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(png(1, 1)) })
  servers.push(probe)
  await new Promise(done => probe.listen(0, '127.0.0.1', done))
  const probePort = probe.address().port
  const probeUrl = `https://127.0.0.1:${probePort}/x.png`
  const links = [probeUrl, `http://127.0.0.1:${probePort}/x.png`, 'https://localhost/x.png', 'https://10.0.0.1/a.png', 'https://[::1]/a.png', 'https://192.168.1.1/a.png', 'not a link']
  let probeHits = 0
  probe.on('request', () => { probeHits++ })
  const checked = await api('/api/check-urls', { method: 'POST', body: { urls: links } })
  assert.equal(checked.status, 200)
  for (const link of links) {
    const result = checked.data.results[link]
    assert.equal(result.ok, false, link)
    assert.equal(result.status, 0, link)
    assert.ok(result.error, link)
  }
  assert.match(checked.data.results[probeUrl].error, /home network/)
  assert.match(checked.data.results['https://localhost/x.png'].error, /home network/)
  assert.equal(probeHits, 0, 'test server was never reached')
  assert.equal((await api('/api/check-urls', { method: 'POST', body: { urls: Array(41).fill('https://a.b') } })).status, 400)

  // Repair links: a link from another storage repo maps to the same picture in the current storage.
  await api('/api/settings', { method: 'PUT', body: { storageRepo: '', imageHost: 'jsdelivr' } })
  const stored = upload.data.url
  const name = /uploads\/([0-9a-f]{64}\.png)$/.exec(stored)[1]
  const deadLink = `https://raw.githubusercontent.com/Old/old-pictures/1234567/uploads/${name}`
  const missing = 'https://raw.githubusercontent.com/Old/old-pictures/1234567/uploads/' + 'a'.repeat(64) + '.jpg'
  let repaired = await api('/api/repair-urls', { method: 'POST', body: { urls: [deadLink, missing, stored, 'https://example.com/x.png'] } })
  assert.equal(repaired.status, 200, JSON.stringify(repaired.data))
  assert.deepEqual(repaired.data.map, { [deadLink]: stored })
  await writeFile(join(dataDir, 'repairs.json'), JSON.stringify({ ['a'.repeat(64) + '.jpg']: name }))
  repaired = await api('/api/repair-urls', { method: 'POST', body: { urls: [missing] } })
  assert.deepEqual(repaired.data.map, { [missing]: stored }, 'a hand-made repair entry is used')

  // A saved add-on copy never keeps a stale upload link the Mac can repair, in any of its signatures.
  const deadImg = `<img src="${deadLink}" width="80">`
  const savedCopy = await api('/api/webmail-signature', { method: 'PUT', body: { html: deadImg, profile: 'work',
    signatures: { work: { label: 'Work', html: deadImg, outlookHtml: `<p>${deadImg}</p>` } }, defaultProfile: 'work' } })
  assert.equal(savedCopy.status, 200)
  for (const html of [savedCopy.data.html, savedCopy.data.signatures.work.html, savedCopy.data.signatures.work.outlookHtml]) {
    assert.ok(html.includes(stored) && !html.includes('old-pictures'), html)
  }
  const missingImg = `<img src="${missing}">`
  await writeFile(join(dataDir, 'repairs.json'), '{}')
  assert.equal((await api('/api/webmail-signature', { method: 'PUT', body: { html: missingImg, profile: 'work' } })).data.html, missingImg, 'a link with no match is kept')
  assert.equal((await api('/api/repair-urls', { method: 'POST', body: { urls: 'no' } })).status, 400)
  assert.equal((await api('/api/repair-urls', { method: 'POST', body: { urls: [] }, headers: {} })).status, 403)

  // A stale tab can read the newer copy but may not silently replace it.
  const installed = (await api('/api/webmail-signature')).data
  assert.equal((await api('/api/webmail-signature', { method: 'PUT', body: { profile: 'other', html: 'stale', expectedUpdatedAt: installed.updatedAt - 1 } })).status, 409)
  assert.equal((await api('/api/webmail-signature')).data.html, installed.html)
  const macCopy = (await api('/api/state')).data
  assert.equal((await api('/api/state', { method: 'PUT', body: { state: { stale: true }, expectedSavedAt: macCopy.savedAt - 1 } })).status, 409)
  assert.deepEqual((await api('/api/state')).data, macCopy)

  // Apple Mail through the server.
  sys.running = true
  let install = await api('/api/mail/install', { method: 'POST', body: { signatures: [{ profile: 'work', name: 'SigFree', html: '<b>Work</b>' }] } })
  assert.equal(install.status, 200, JSON.stringify(install.data))
  assert.deepEqual(install.data.installed, [{ profile: 'work', name: 'SigFree', id: 'OLD-SIG', created: false }])
  assert.ok((await readdir(cloud)).includes('OLD-SIG.mailsignature'), 'iCloud copy written')
  install = await api('/api/mail/install', { method: 'POST', body: { signatures: [{ profile: 'me', name: 'Personal', html: 'me' }] } })
  assert.equal(install.status, 409)
  assert.equal(install.data.needsRestart, true)
  assert.deepEqual(mailCalls, [])
  install = await api('/api/mail/install', { method: 'POST', body: { restart: true, signatures: [{ profile: 'me', name: 'Personal', html: 'me' }], assign: { 'ACC-1': 'me' } } })
  assert.equal(install.status, 200, JSON.stringify(install.data))
  assert.equal(install.data.restarted, true)
  assert.deepEqual(mailCalls, ['quit', 'open'])
  const map = await readPlist(join(local, 'AccountsMap.plist'), {})
  assert.deepEqual(map['ACC-1'].Signatures, ['FOREIGN', install.data.installed[0].id])
  status = (await api('/api/status')).data
  assert.deepEqual(status.mail.signatures.map(s => s.profile), ['work', 'me'])
  assert.equal(status.mail.accounts[0].profile, 'me', 'the account shows the profile it uses')
  assert.equal(status.mail.signatures[1].hash, htmlHash('me'))
  assert.equal((await api('/api/mail/install', { method: 'POST', body: { signatures: 'no' } })).status, 400)
  assert.equal((await api('/api/mail/open-access', { method: 'POST' })).status, 200)
  assert.equal(accessOpened, 1)

  // A new profile can take over a Mail signature SigFree does not manage yet, and only that one.
  const listed = await readPlist(join(local, 'AllSignatures.plist'), [])
  await writeFile(join(local, 'AllSignatures.plist'), plistXml([...listed, { SignatureIsRich: true, SignatureName: 'Work', SignatureUniqueId: 'EXTRA-SIG' }]))
  const before = (await api('/api/status')).data.mail.signatures
  const foreign = before.find(sig => !sig.profile)
  assert.ok(foreign, 'a Mail signature SigFree does not manage')
  assert.equal((await api('/api/mail/install', { method: 'POST', body: { restart: true, signatures: [{ profile: 'school', name: 'School', html: 'x', replace: 'bad id!' }] } })).status, 400)
  assert.equal((await api('/api/mail/install', { method: 'POST', body: { restart: true, signatures: [{ profile: 'school', name: 'School', html: 'x', replace: 'NOT-THERE' }] } })).status, 400)
  const taken = before.find(sig => sig.profile === 'work')
  assert.equal((await api('/api/mail/install', { method: 'POST', body: { restart: true, signatures: [{ profile: 'school', name: 'School', html: 'x', replace: taken.id }] } })).status, 400, 'cannot take a managed one')
  install = await api('/api/mail/install', { method: 'POST', body: { restart: true, signatures: [{ profile: 'school', name: 'School', html: 'school', replace: foreign.id }] } })
  assert.equal(install.status, 200, JSON.stringify(install.data))
  assert.equal(install.data.installed[0].id, foreign.id)
  assert.equal(install.data.installed[0].created, false)
  status = (await api('/api/status')).data
  assert.equal(status.mail.signatures.find(sig => sig.id === foreign.id).profile, 'school')
  assert.equal(status.mail.signatures.find(sig => sig.id === foreign.id).name, 'School')

  // The add-on folder opens in Finder; status says which add-on version is in the folder.
  assert.equal((await api('/api/addon/reveal', { method: 'POST' })).status, 200)
  assert.equal(addonRevealed, 1)
  assert.match(status.addon.latest, /^\d+\.\d+\.\d+$/)

  console.log('PASS: server guards, static files, settings, fake GitHub setup and uploads, webmail defaults and add-on check-in, state backups, check-urls refusals, picture size parsers, Apple Mail routes')
} catch (error) {
  failed = true
  console.error(error)
} finally {
  for (const server of servers) server.close()
  try { execFileSync('/usr/bin/chflags', ['-R', 'nouchg', root]) } catch { /* nothing locked */ }
  await rm(root, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
