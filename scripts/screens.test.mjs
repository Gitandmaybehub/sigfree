// Checks small screen rules that need no browser: what a list row shows, picture sizes and error words.
// Run: node scripts/screens.test.mjs
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { rolldown } from 'rolldown'
import { importGlobPlugin } from 'rolldown/experimental'

const root = fileURLToPath(new URL('../', import.meta.url))
const bundle = await rolldown({
  input: 'screens-check',
  transform: { define: { 'process.env.NODE_ENV': '"production"' } },
  // importGlobPlugin fills import.meta.glob the way Vite does (optional src/lib/presets.local.ts).
  plugins: [importGlobPlugin(), {
    name: 'screens-check',
    resolveId: (id) => id === 'screens-check' ? `${root}src/screens-check.ts` : null,
    load: (id) => id.endsWith('/screens-check.ts') ? `
      export { createElement } from 'react'
      export { renderToStaticMarkup } from 'react-dom/server.browser'
      export { Rules } from ${JSON.stringify(`${root}src/pages/install/Addon.tsx`)}
      export { uploadPhoto } from ${JSON.stringify(`${root}src/lib/upload.ts`)}
      export { backupError } from ${JSON.stringify(`${root}src/pages/settings/util.ts`)}
      export { parseSavedState } from ${JSON.stringify(`${root}src/lib/storage.ts`)}
    ` : id.endsWith('.css') ? { code: '', moduleType: 'js' } : null,
  }],
})
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false })
await bundle.close()
const lib = await import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`)

/* ---------- An address that still uses a deleted signature ---------- */

const rulesFor = (profile, signatures) => lib.renderToStaticMarkup(lib.createElement(lib.Rules, {
  rules: [{ address: 'a@example.test', profile }], profiles: [{ id: 'work', label: 'Work' }, { id: 'home', label: 'Home' }], signatures, fallback: 'work', onSave() {},
}))
const chosen = (html) => /<option[^>]*selected=""[^>]*>([^<]*)</.exec(html)?.[1]
assert.equal(chosen(rulesFor('home', {})), 'Home')
assert.equal(rulesFor('home', {}).match(/<option/g).length, 2)
assert.equal(chosen(rulesFor('old', { old: { label: 'School', html: '<b>School</b>' } })), 'School', 'the row names the signature the add-on really adds')
assert.equal(chosen(rulesFor('old', {})), 'Removed signature')

/* ---------- What Load backup says about a bad file ---------- */

const whyNot = (raw) => { try { lib.parseSavedState(raw); return '' } catch (error) { return lib.backupError(error) } }
const backup = (style) => ({ version: 2, workspace: { active: 'work', profiles: [{ id: 'work', label: 'Work', data: {}, style }] } })
assert.equal(whyNot(backup({})), '')
assert.equal(whyNot(backup({ font: 'missing' })), 'A signature in this backup could not be read. Your signatures were not replaced.')
assert.equal(whyNot({ hello: 1 }), 'This is not a SigFree backup.')
assert.equal(lib.backupError(new TypeError('x is undefined')), 'This file is not a SigFree backup.')

/* ---------- How large an uploaded picture stays ---------- */

const drawn = [], sent = []
Object.assign(globalThis, {
  createImageBitmap: async () => ({ width: 1200, height: 300, close() {} }),
  document: { createElement: () => ({ getContext: () => ({ drawImage: (_image, _x, _y, width, height) => drawn.push([width, height]) }), toBlob: (done, type) => done(new Blob(['x'], { type })) }) },
  fetch: async (path) => sent.push(path) && Response.json({ url: 'https://host.test/a.jpg', width: 1, height: 1, bytes: 1 }),
})
const picture = new File(['x'], 'a.jpg', { type: 'image/jpeg' })
await lib.uploadPhoto(picture, 480)
await lib.uploadPhoto(picture, 480, 520)
await lib.uploadPhoto(picture, 960, 320)
await lib.uploadPhoto(picture, 480, 720)
assert.deepEqual(drawn, [[480, 120], [1040, 260], [960, 240]], 'a banner keeps twice the width it is shown at, and a smaller original is sent as it is')

// macOS shrinks a HEIC, so the server has to hear how large a banner may stay.
sent.length = 0
const heic = new File(['x'], 'a.heic', { type: 'image/heic' })
await lib.uploadPhoto(heic, 480)
await lib.uploadPhoto(heic, 480, 520)
assert.deepEqual(sent, ['/api/images', '/api/images?max=1040'])

console.log('PASS: address rows for deleted signatures, picture sizes and backup file errors')
// React's page writer keeps a channel open, which would hold this run open too.
process.exit(0)
