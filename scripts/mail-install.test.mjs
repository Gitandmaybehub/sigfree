// Tests for the Apple Mail writer. Everything runs on temp folders with a fake Mail.
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, chmod } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { qpEncode, qpDecode, signatureFile, cleanHtml, plistXml, readPlist, installMail, mailInfo, htmlHash, signatureBody } from './mail-install.mjs'

const roots = []
async function setup({ icloud = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'sigfree-mail-test-'))
  roots.push(root)
  const local = join(root, 'local'), cloud = join(root, 'cloud'), data = join(root, 'data')
  await mkdir(local)
  await writeFile(join(local, 'AllSignatures.plist'), plistXml([
    { SignatureIsRich: false, SignatureName: 'Old one', SignatureUniqueId: 'FOREIGN-1' },
  ]))
  await writeFile(join(local, 'AccountsMap.plist'), plistXml({
    'ACC-1': { AccountURL: 'imap://me%40example.com/', Signatures: ['FOREIGN-1'] },
    'ACC-2': { AccountURL: 'imap://me%40example.com@imap.example.com/', Signatures: [] },
    'ACC-3': { AccountURL: 'imap://other%40example.org/', Signatures: [], Extra: 'keep & me <ok>' },
  }))
  if (icloud) {
    await mkdir(cloud)
    await writeFile(join(cloud, 'AllSignatures.plist'), plistXml([{ SignatureIsRich: false, SignatureName: 'Old one', SignatureUniqueId: 'FOREIGN-1' }]))
  }
  return { dirs: { local, icloud: icloud ? cloud : null }, dataDir: data, root }
}

function fakeMail(running = false, { quitFails = false } = {}) {
  const calls = []
  return {
    calls, running,
    async isMailRunning() { calls.push('check'); return this.running },
    async quitMail() { calls.push('quit'); if (quitFails) throw new Error('no permission'); this.running = false },
    async openMail() { calls.push('open'); this.running = true },
  }
}

const sigFile = (dir, id) => readFile(join(dir, `${id}.mailsignature`), 'utf8')
const bodyOf = text => qpDecode(text.split('\n\n').slice(1).join('\n\n'))

try {
  // Quoted-printable round trip.
  const samples = ['café = crème', 'a'.repeat(300), 'ends with space ', 'tab\t', 'é'.repeat(80), 'x=y'.repeat(60), 'two\nlines', '']
  for (const text of samples) {
    const encoded = qpEncode(text)
    assert.equal(qpDecode(encoded), text, `round trip for ${JSON.stringify(text.slice(0, 20))}`)
    for (const line of encoded.split('\n')) {
      assert.ok(line.length <= 76, 'no line longer than 76')
      assert.ok(!/[ \t]$/.test(line), 'no bare trailing space')
      assert.ok(!/=[0-9A-F]?$/.test(line) || line.endsWith('='), 'no split =XX')
      assert.ok(/^[\x20-\x7E\t]*$/.test(line), 'only printable ASCII')
    }
  }
  assert.equal(qpEncode('é='), '=C3=A9=3D')
  assert.equal(qpEncode('a '), 'a=20')

  // Header shape.
  const file = signatureFile('<p onclick="x()">Hi</p><script>bad()</script><style>p{}</style>')
  const [header] = file.split('\n\n')
  const lines = header.split('\n')
  assert.equal(lines[0], 'Content-Transfer-Encoding: quoted-printable')
  assert.equal(lines[1], 'Content-Type: text/html;')
  assert.equal(lines[2], '\tcharset=utf-8')
  assert.match(lines[3], /^Message-Id: <[0-9A-F-]{36}>$/)
  assert.equal(lines[4], 'Mime-Version: 1.0 (Mac OS X Mail 16.0 \\(3864.700.51.1.1\\))')
  assert.equal(bodyOf(file), '<body dir="auto"><p>Hi</p></body>')
  assert.notEqual(signatureFile('x').split('\n')[3], signatureFile('x').split('\n')[3], 'fresh Message-Id each write')
  assert.equal(cleanHtml('<img src="a" onerror=alert(1) ONLOAD=\'x\'>'), '<img src="a">')

  // New install creates plist entries, keeps foreign ones, makes a backup.
  {
    const t = await setup()
    const sys = fakeMail(false)
    const result = await installMail({ ...t, sys, signatures: [{ profile: 'main', name: 'Main', html: '<b>Main é</b>' }] })
    assert.equal(result.ok, true)
    assert.equal(result.restarted, false)
    assert.equal(result.installed[0].created, true)
    const id = result.installed[0].id
    assert.match(id, /^[0-9A-F-]{36}$/)
    const all = await readPlist(join(t.dirs.local, 'AllSignatures.plist'), [])
    assert.deepEqual(all, [
      { SignatureIsRich: false, SignatureName: 'Old one', SignatureUniqueId: 'FOREIGN-1' },
      { SignatureIsRich: true, SignatureName: 'Main', SignatureUniqueId: id },
    ])
    assert.equal(bodyOf(await sigFile(t.dirs.local, id)), '<body dir="auto"><b>Main é</b></body>')
    assert.deepEqual(JSON.parse(await readFile(join(t.dataDir, 'mail-signatures.json'), 'utf8')), { main: id })
    const backups = await readdir(join(t.dataDir, 'mail-backups'))
    assert.equal(backups.length, 1)
    assert.deepEqual(await readdir(join(t.dataDir, 'mail-backups', backups[0])), ['local-AllSignatures.plist'])
    assert.ok(!sys.calls.includes('quit'))
    // The file is locked against Mail.
    assert.match(execFileSync('/bin/ls', ['-lO', join(t.dirs.local, `${id}.mailsignature`)]).toString(), /uchg/)

    // Update while Mail runs: no plist change, no restart.
    const before = await readFile(join(t.dirs.local, 'AllSignatures.plist'), 'utf8')
    sys.running = true
    const update = await installMail({ ...t, sys, signatures: [{ profile: 'main', name: 'Main', html: '<b>New</b>' }] })
    assert.equal(update.ok, true)
    assert.equal(update.installed[0].created, false)
    assert.equal(update.installed[0].id, id)
    assert.equal(bodyOf(await sigFile(t.dirs.local, id)), '<body dir="auto"><b>New</b></body>')
    assert.equal(await readFile(join(t.dirs.local, 'AllSignatures.plist'), 'utf8'), before)
    assert.ok(!sys.calls.includes('quit'))

    // Mail info lists accounts (duplicates merged) and the managed profile.
    const info = await mailInfo({ dirs: t.dirs, dataDir: t.dataDir, sys })
    assert.equal(info.available, true)
    assert.equal(info.access, 'ok')
    assert.equal(info.running, true)
    assert.deepEqual(info.accounts, [{ id: 'ACC-1', email: 'me@example.com', ids: ['ACC-1', 'ACC-2'], profile: '', signatures: ['FOREIGN-1'] }, { id: 'ACC-3', email: 'other@example.org', ids: ['ACC-3'], profile: '', signatures: [] }])
    assert.deepEqual(info.signatures.map(s => s.profile), ['', 'main'])
    // The fingerprint matches the HTML that was written, so the page can tell Mail is up to date.
    assert.equal(info.signatures[1].hash, htmlHash('<b>New</b>'))
    assert.equal(info.signatures[0].hash, '', 'no file for the old signature: empty fingerprint')
    assert.equal(signatureBody(signatureFile('<b>é = x</b>')), '<b>é = x</b>')

    // A new signature while Mail runs, without restart: the safe part is done, the rest waits.
    const pending = await installMail({ ...t, sys, signatures: [{ profile: 'main', name: 'Main', html: '<b>Newer</b>' }, { profile: 'personal', name: 'Me', html: 'me' }] })
    assert.equal(pending.ok, false)
    assert.equal(pending.needsRestart, true)
    assert.equal(pending.error, 'Mail has to restart to add this signature.')
    assert.deepEqual(pending.installed.map(s => s.profile), ['main'])
    assert.deepEqual(pending.notDone, [{ profile: 'personal', name: 'Me' }])
    assert.equal(bodyOf(await sigFile(t.dirs.local, id)), '<body dir="auto"><b>Newer</b></body>')
    assert.equal(await readFile(join(t.dirs.local, 'AllSignatures.plist'), 'utf8'), before)

    // Restart path: quit, then write, then open, in that order.
    sys.calls.length = 0
    const restarted = await installMail({ ...t, sys, restart: true, signatures: [{ profile: 'personal', name: 'Me', html: 'me' }],
      assign: { 'ACC-1': 'personal', 'ACC-3': 'main' } })
    assert.equal(restarted.ok, true)
    assert.equal(restarted.restarted, true)
    assert.equal(restarted.assigned, 2)
    assert.deepEqual(sys.calls.filter(call => call !== 'check'), ['quit', 'open'])
    const personal = restarted.installed[0].id
    let map = await readPlist(join(t.dirs.local, 'AccountsMap.plist'), {})
    assert.deepEqual(map['ACC-1'].Signatures, ['FOREIGN-1', personal], 'foreign uuid kept, ours added')
    assert.deepEqual(map['ACC-3'].Signatures, [id])
    assert.equal(map['ACC-3'].Extra, 'keep & me <ok>', 'unmanaged keys kept')
    assert.equal(map['ACC-1'].AccountURL, 'imap://me%40example.com/')

    // Swap and clear: only managed uuids are removed.
    sys.running = false
    const swap = await installMail({ ...t, sys, signatures: [], assign: { 'ACC-1': 'main', 'ACC-3': '' } })
    assert.equal(swap.ok, true)
    map = await readPlist(join(t.dirs.local, 'AccountsMap.plist'), {})
    assert.deepEqual(map['ACC-1'].Signatures, ['FOREIGN-1', id])
    assert.deepEqual(map['ACC-3'].Signatures, [])
    assert.ok((await readdir(join(t.dataDir, 'mail-backups'))).length >= 3)

    // Quit failure gives a plain instruction.
    const stuck = fakeMail(true, { quitFails: true })
    const quitFail = await installMail({ ...t, sys: stuck, restart: true, signatures: [{ profile: 'third', name: 'Third', html: '3' }] })
    assert.equal(quitFail.ok, false)
    assert.match(quitFail.error, /Command Q/)
    assert.ok(!stuck.calls.includes('open'))
  }

  // Adopting an existing signature named "SigFree", with the iCloud copy.
  {
    const t = await setup({ icloud: true })
    await writeFile(join(t.dirs.local, 'AllSignatures.plist'), plistXml([{ SignatureIsRich: true, SignatureName: 'SigFree', SignatureUniqueId: 'EXISTING-UUID' }]))
    await writeFile(join(t.dirs.icloud, 'AllSignatures.plist'), plistXml([{ SignatureIsRich: true, SignatureName: 'SigFree', SignatureUniqueId: 'EXISTING-UUID' }]))
    const sys = fakeMail(true)
    const result = await installMail({ ...t, sys, signatures: [{ profile: 'main', name: 'SigFree', html: 'hello' }] })
    assert.equal(result.ok, true, 'adopted signature updates without restart')
    assert.equal(result.installed[0].id, 'EXISTING-UUID')
    assert.equal(result.installed[0].created, false)
    assert.equal(bodyOf(await sigFile(t.dirs.icloud, 'EXISTING-UUID')), '<body dir="auto">hello</body>')
    assert.equal(await sigFile(t.dirs.icloud, 'EXISTING-UUID').then(bodyOf), await sigFile(t.dirs.local, 'EXISTING-UUID').then(bodyOf))

    // A new one goes to both lists; iCloud has no AccountsMap.
    sys.running = false
    const added = await installMail({ ...t, sys, signatures: [{ profile: 'work', name: 'Work', html: 'w' }] })
    const cloudAll = await readPlist(join(t.dirs.icloud, 'AllSignatures.plist'), [])
    assert.deepEqual(cloudAll.map(entry => entry.SignatureUniqueId), ['EXISTING-UUID', added.installed[0].id])
    assert.ok((await readdir(t.dirs.icloud)).includes(`${added.installed[0].id}.mailsignature`))
    assert.ok(!(await readdir(t.dirs.icloud)).includes('AccountsMap.plist'))
  }

  // Cancelling a restart must leave an unmanaged signature and its ownership alone.
  {
    const t = await setup({ icloud: true })
    for (const dir of Object.values(t.dirs)) await writeFile(join(dir, 'FOREIGN-1.mailsignature'), 'original')
    const pending = await installMail({ ...t, sys: fakeMail(true), signatures: [
      { profile: 'work', name: 'Work', replace: 'FOREIGN-1', html: 'replacement' },
    ] })
    assert.equal(pending.needsRestart, true)
    assert.deepEqual(pending.installed, [])
    assert.deepEqual(pending.notDone, [{ profile: 'work', name: 'Work' }])
    for (const dir of Object.values(t.dirs)) assert.equal(await sigFile(dir, 'FOREIGN-1'), 'original')
    await assert.rejects(readFile(join(t.dataDir, 'mail-signatures.json')), { code: 'ENOENT' })
  }

  // A deleted Mail signature cannot take priority over an explicit replacement.
  {
    const t = await setup()
    await mkdir(t.dataDir)
    const file = join(t.dataDir, 'mail-signatures.json')
    await writeFile(file, JSON.stringify({ work: 'DELETED' }))
    const result = await installMail({ ...t, sys: fakeMail(), signatures: [
      { profile: 'work', name: 'Work', replace: 'FOREIGN-1', html: 'replacement' },
    ] })
    assert.equal(result.installed[0].id, 'FOREIGN-1')
    assert.equal(result.installed[0].created, false)
    assert.equal(JSON.parse(await readFile(file, 'utf8')).work, 'FOREIGN-1')
    assert.equal((await readPlist(join(t.dirs.local, 'AllSignatures.plist'), [])).length, 1)
  }

  // A malformed signature ID from managed state or plist cannot escape the Mail signatures directory.
  {
    const t = await setup()
    await mkdir(t.dataDir)
    await writeFile(join(t.dataDir, 'mail-signatures.json'), JSON.stringify({ work: '../escape' }))
    await assert.rejects(installMail({ ...t, sys: fakeMail(), signatures: [
      { profile: 'work', name: 'Work', html: '<b>x</b>' },
    ] }), /signature ID is not valid/)
  }

  // Missing folder and access denied.
  {
    const t = await setup()
    const missing = await installMail({ dirs: { local: join(t.root, 'nope'), icloud: null }, dataDir: t.dataDir, sys: fakeMail(), signatures: [{ profile: 'a', name: 'A', html: 'a' }] })
    assert.equal(missing.code, 'missing')
    await chmod(t.dirs.local, 0o000)
    const denied = await installMail({ ...t, sys: fakeMail(), signatures: [{ profile: 'a', name: 'A', html: 'a' }] })
    assert.deepEqual(denied, { ok: false, code: 'access', error: 'SigFree needs Full Disk Access to reach Mail\'s signature folder.' })
    assert.equal((await mailInfo({ ...t, sys: fakeMail() })).access, 'denied')
    await chmod(t.dirs.local, 0o700)
    await assert.rejects(installMail({ ...t, sys: fakeMail(), signatures: [{ profile: '', name: 'A', html: 'a' }] }), /profile/)
  }

  // Backups keep only the newest 10 folders.
  {
    const t = await setup()
    const sys = fakeMail()
    for (let i = 0; i < 12; i++) {
      await installMail({ ...t, sys, signatures: [{ profile: 'p', name: `Name ${i}`, html: 'x' }] })
      await new Promise(done => setTimeout(done, 3))
    }
    assert.equal((await readdir(join(t.dataDir, 'mail-backups'))).length, 10)
  }
  console.log('PASS: mail-install quoted-printable, header, install, update while running, needsRestart, restart order, assign, adopt, iCloud copy, backups, access errors')
} finally {
  for (const root of roots) {
    execFileSync('/usr/bin/chflags', ['-R', 'nouchg', root])
    await rm(root, { recursive: true, force: true })
  }
}
