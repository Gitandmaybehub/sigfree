// A test copy of SigFree for checking the screens. It never touches real data:
// temp folders, fake GitHub, a fake Apple Mail folder, fake link checks, and nothing opens on the Mac.
// Run: npm run build && node scripts/sandbox.mjs [port]   (default port 8794)
// Options (environment): SANDBOX_DIST=<built folder>, SANDBOX_STORAGE=ready, SANDBOX_MAIL=running, SANDBOX_ONLINE=1.
// Then open http://127.0.0.1:<port>/ in a headless browser.
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join, resolve, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { createApp, fakeGitHub } from './server.mjs'
import { plistXml } from './mail-install.mjs'

const port = Number(process.argv[2] || process.env.PORT || 8794)
const root = await mkdtemp(join(tmpdir(), 'sigfree-sandbox-'))
const dataDir = join(root, 'data'), local = join(root, 'mail'), cloud = join(root, 'cloud')
await mkdir(local, { recursive: true }); await mkdir(cloud, { recursive: true })
// One Mail signature SigFree does not manage yet, and two accounts, like a real Mac.
await writeFile(join(local, 'AllSignatures.plist'), plistXml([{ SignatureIsRich: true, SignatureName: 'SigFree', SignatureUniqueId: 'AAAA-OLD' }]))
await writeFile(join(local, 'AAAA-OLD.mailsignature'), 'Content-Type: text/html\n\n<body>old</body>')
await writeFile(join(local, 'AccountsMap.plist'), plistXml({
  'ACC-GMAIL': { AccountURL: 'imap://owner%40example.com/', Signatures: ['AAAA-OLD'] },
  'ACC-ICLOUD': { AccountURL: 'imap://owner%40icloud.example/', Signatures: [] },
}))
await writeFile(join(cloud, 'AllSignatures.plist'), plistXml([{ SignatureIsRich: true, SignatureName: 'SigFree', SignatureUniqueId: 'AAAA-OLD' }]))

const github = fakeGitHub('tester')
// Storage starts missing, so the setup flow can be tested. Set SANDBOX_STORAGE=ready to start with it set up.
if (process.env.SANDBOX_STORAGE === 'ready') await github.createRepo('tester/sigfree-pictures')

let running = process.env.SANDBOX_MAIL === 'running'
const sys = {
  async isMailRunning() { return running },
  async quitMail() { running = false },
  async openMail() { running = true },
}

// Links into the fake storage answer like the real thing; everything else answers 404 unless SANDBOX_ONLINE=1.
const real = (await import('./server.mjs')).checkUrl
async function checkUrl(url) {
  const answer = await github.fetch(url).catch(() => null)
  if (answer && answer.status === 200) {
    const size = (await import('./server.mjs')).imageSize(answer.bytes)
    return { ok: true, status: 200, type: answer.type, ...size, bytes: answer.bytes.length, error: '' }
  }
  if (process.env.SANDBOX_ONLINE === '1') return real(url)
  if (url.startsWith('https://www.google.com/s2/favicons')) return { ok: true, status: 200, type: 'image/png', width: 64, height: 64, bytes: 900, error: '' }
  return { ok: false, status: 404, type: 'text/plain', width: 0, height: 0, bytes: 9, error: 'The link answered with error 404.' }
}

const app = createApp({
  port, dataDir, github, sys, checkUrl,
  // SANDBOX_DIST lets each helper test its own build folder, so two builds never mix.
  staticRoot: resolve(process.env.SANDBOX_DIST || resolve(dirname(fileURLToPath(import.meta.url)), '../dist')),
  mailDirs: { local, icloud: cloud },
  openAccess: async () => {},
  revealAddon: async () => {},
})
// Pictures "uploaded" to the fake GitHub only exist here. The workspace test asks this
// address for them, so test pages can show uploaded pictures: GET /__fake-picture?url=<picture link>.
const handler = app.server.listeners('request')[0]
app.server.removeAllListeners('request')
app.server.on('request', async (req, res) => {
  if (process.env.SANDBOX_LOCAL_MEDIA === '1') res.setHeader('Content-Security-Policy', "img-src 'self' data:; connect-src 'self'")
  if (!req.url.startsWith('/__fake-picture?')) return handler(req, res)
  const url = new URL(req.url, app.origin).searchParams.get('url') || ''
  const got = await github.fetch(url).catch(() => null)
  res.writeHead(got?.status || 404, { 'Content-Type': got?.type || 'text/plain', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' })
  res.end(got?.bytes || 'Not found')
})
app.server.listen(port, '127.0.0.1', () => console.log(`SigFree sandbox: ${app.origin} (data in ${root})`))
const stop = async () => {
  app.server.close()
  try { execFileSync('/usr/bin/chflags', ['-R', 'nouchg', root]) } catch { /* nothing locked */ }
  await rm(root, { recursive: true, force: true })
  process.exit(0)
}
process.on('SIGINT', stop); process.on('SIGTERM', stop)
