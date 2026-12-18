// Checks the signature engine (src/lib/render.ts) the way mail apps will see what it writes.
// Run: node scripts/render.test.mjs
// 1. Input checks: bad links, bad pictures and bad saved styles are refused.
// 2. Layout math, picture positions, contact lines, hosted icons and the plain text copy.
// 3. Every layout, with Outlook fonts on and off and preview marks on and off, against the rules in
//    docs/research/mail-clients-2026-11.md (section 13). Every problem is listed before the test fails.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { rolldown } from 'rolldown'
import { importGlobPlugin } from 'rolldown/experimental'

const root = fileURLToPath(new URL('../', import.meta.url))
const sources = [...['render', 'output', 'exporters', 'validation', 'presets', 'icons', 'brandIcons'].map((name) => `src/lib/${name}.ts`), 'src/types.ts']
const bundle = await rolldown({
  input: 'signature-check',
  // importGlobPlugin fills import.meta.glob the way Vite does (optional src/lib/presets.local.ts).
  plugins: [importGlobPlugin(), {
    name: 'signature-check',
    resolveId: (id) => id === 'signature-check' ? '\0signature-check' : null,
    load: (id) => id === '\0signature-check' ? sources.map((file) => `export * from ${JSON.stringify(root + file)};`).join('\n') : null,
  }],
})
const { output } = await bundle.generate({ format: 'esm' })
await bundle.close()
const lib = await import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`)
const templates = Object.keys(lib.TEMPLATE_META)
const TABLE = 'cellpadding="0" cellspacing="0" border="0" role="presentation"'

/* ---------- 1. Input checks ---------- */

const png = 'data:image/png;base64,aGVsbG8='
assert.equal(lib.normalizeImageUrl(png), png)
for (const value of ['javascript:alert(1)', 'data:image/svg+xml;base64,PHN2Zz4=', 'file:///tmp/photo.png', 'https://user:pass@host.test/a']) {
  assert.equal(lib.normalizeImageUrl(value), '')
}
assert.equal(lib.normalizeUrl('mailto:me@host.test'), 'mailto:me@host.test')
assert.equal(lib.normalizeUrl('host.test/about'), 'https://host.test/about')
assert.equal(lib.normalizeUrl('javascript:alert(1)'), '')
assert.equal(lib.normalizeUrl(png), '')
assert.equal(lib.normalizeUrl('java\tscript:alert(1)'), '')
assert.ok(!Object.hasOwn(lib.normalizeData(JSON.parse('{"socials":{"__proto__":"blocked"}}')).socials, '__proto__'))
assert.equal(lib.parseSocialValue(lib.SOCIALS[0], 'icon:https://host.test/icon.png|'), null)
assert.equal(lib.parseSocialValue(lib.SOCIALS[0], 'javascript:alert(1)'), null)
assert.throws(() => lib.normalizeData({ name: 123 }))
assert.throws(() => lib.normalizeData({ banner: null }))
assert.throws(() => lib.normalizeData({ socials: [] }))
assert.throws(() => lib.normalizeData({ socials: { github: 42 } }))
assert.throws(() => lib.normalizeStyle({ template: '__proto__' }))
assert.throws(() => lib.normalizeStyle({ font: 'missing' }))
assert.throws(() => lib.normalizeStyle({ photoPosition: 'floating' }))
assert.throws(() => lib.normalizeStyle({ logoPosition: '<script>' }))
assert.equal(lib.normalizeStyle({}).photoPosition, 'left')
assert.equal(lib.normalizeStyle({}).signatureWidth, 520)
assert.throws(() => lib.normalizeStyle({ signatureWidth: 230 }))
assert.throws(() => lib.normalizeStyle({ photoSize: Infinity }))
assert.throws(() => lib.normalizeStyle({ accent: '#fff; background:url(x)' }))
assert.throws(() => lib.normalizeStyle({ baseSize: NaN }))
assert.equal(lib.normalizeData({ cta: { text: 'Contact' } }).cta.text, 'Contact')

/* ---------- 2. Layout math, contact lines, icons, plain text ---------- */

const data = { ...lib.DEFAULT_DATA, name: 'A & B <Studio>', photoUrl: png, title: 'Owner', company: 'Studio', phone: '+1 555 0100', mobile: '+1 555 0101', address: 'Office', socials: {} }
for (const template of templates) {
  const html = lib.renderSignature(data, { ...lib.DEFAULT_STYLE, template })
  assert.ok(html.includes('A &amp; B &lt;Studio&gt;'), template)
  assert.ok(!html.includes('https://data:'), template)
  const stack = []
  for (const [, close, tag] of html.matchAll(/<(\/)?([a-z]+)\b[^>]*>/gi)) {
    if (close) { assert.equal(stack.pop(), tag, `${template}: mismatched ${tag}`); continue }
    if (tag === 'tr') assert.ok(['table', 'tbody', 'thead', 'tfoot'].includes(stack.at(-1)), `${template}: row outside table`)
    if (tag === 'td') assert.equal(stack.at(-1), 'tr', `${template}: cell outside row`)
    if (!['img', 'br', 'hr', 'meta', 'link', 'input'].includes(tag)) stack.push(tag)
  }
  assert.equal(stack.length, 0, template)
}

// Photo Card at 520: 12px padding on each side leaves 496. The photo column is 80 + 14 gap = 94, the text column gets the rest.
const savedModes = { data, style: lib.DEFAULT_STYLE, freeform: { enabled: false, html: '<img src="https://example.test/free.png">' } }
assert.ok(lib.profilePictures(savedModes, {}).includes(png))
assert.ok(!lib.profilePictures(savedModes, {}).includes('https://example.test/free.png'))
savedModes.freeform.enabled = true
assert.deepEqual(lib.profilePictures(savedModes, {}), ['https://example.test/free.png'])

const card = lib.renderSignature(data, { ...lib.DEFAULT_STYLE, template: 'cesCard' })
assert.ok(card.startsWith(`<table ${TABLE} width="520" style="width:520px;">`))
assert.ok(card.includes(`<table ${TABLE} width="496" style="width:496px;table-layout:fixed;"><tr><td width="94" valign="top" style="width:94px;">`))
assert.ok(card.includes(`<td width="402" valign="top" style="width:402px;word-wrap:break-word;overflow-wrap:break-word;"><table ${TABLE} width="402" style="width:402px;table-layout:fixed;">`))
assert.ok(!card.includes('width="100%"'))
assert.ok(!card.includes('border:1px solid'))
// Pictures on both sides take room from the text column, never from the signature width.
const sides = lib.renderSignature({ ...data, logoUrl: 'data:image/png;base64,d29ybGQ=' }, { ...lib.DEFAULT_STYLE, logoPosition: 'right' })
assert.ok(sides.startsWith(`<table ${TABLE} width="520"`))
assert.ok(sides.includes('<td width="94" valign="top" style="width:94px;">') && sides.includes('<td width="308" valign="top"'))
// At the smallest width the text column keeps 140px and the signature grows to fit.
const narrow = lib.renderSignature({ ...data, logoUrl: 'data:image/png;base64,d29ybGQ=' }, { ...lib.DEFAULT_STYLE, logoPosition: 'right', signatureWidth: 320 })
assert.ok(narrow.startsWith(`<table ${TABLE} width="352"`) && narrow.includes('<td width="140" valign="top"'))

// Each picture lands on the side you picked: left and top come before the name, right and bottom after it.
const logoPng = 'data:image/png;base64,d29ybGQ='
for (const photoPosition of ['left', 'right', 'top', 'bottom']) {
  for (const logoPosition of ['left', 'right', 'top', 'bottom']) {
    const label = `photo ${photoPosition}, logo ${logoPosition}`
    const moved = lib.renderSignature({ ...data, logoUrl: logoPng }, { ...lib.DEFAULT_STYLE, photoPosition, logoPosition, font: 'googleSans' })
    assert.equal((moved.match(/<img /g) || []).length, 2, label)
    assert.ok(moved.includes("'Google Sans', Arial, Helvetica, sans-serif"), label)
    const name = moved.indexOf('>A &amp; B &lt;Studio&gt;</td>')
    const first = (position) => position === 'left' || position === 'top'
    assert.equal(moved.indexOf(`src="${png}"`) < name, first(photoPosition), `${label}: photo on the wrong side`)
    assert.equal(moved.indexOf(`src="${logoPng}"`) < name, first(logoPosition), `${label}: logo on the wrong side`)
  }
}

assert.ok(card.includes(`src="${png}"`))
assert.ok(card.includes('tel:+15550100'))
assert.ok(card.includes('tel:+15550101'))
assert.ok(card.includes('Office'))
// Labels are off until you pick one. Then the word, or its first letter, sits in front of each line.
assert.ok(!card.includes('Mobile'))
const muted = lib.DEFAULT_STYLE.mutedColor
const worded = lib.renderSignature(data, { ...lib.DEFAULT_STYLE, labelStyle: 'word' })
for (const word of ['Phone', 'Mobile', 'Email', 'Website', 'Address']) assert.ok(worded.includes(`<span style="color:${muted};">${word}</span>&nbsp; `), word)
const lettered = lib.renderSignature(data, { ...lib.DEFAULT_STYLE, labelStyle: 'letter' })
for (const letter of ['P', 'M', 'E', 'W', 'A']) assert.ok(lettered.includes(`<span style="color:${muted};">${letter}</span>&nbsp; `), letter)
// Only the lines you picked, in your order.
const picked = lib.renderSignature(data, { ...lib.DEFAULT_STYLE, fieldOrder: 'mobile,phone' })
assert.ok(picked.indexOf('tel:+15550101') < picked.indexOf('tel:+15550100'))
assert.ok(!picked.includes('Office') && !picked.includes('mailto:') && !picked.includes('example.com'))
// Compact Line follows the same switches and order for the lines it shows (phone, email, website).
const compactAll = lib.renderSignature(data, { ...lib.DEFAULT_STYLE, template: 'compactLine' })
assert.ok(compactAll.indexOf('tel:+15550100') < compactAll.indexOf('mailto:') && compactAll.indexOf('mailto:') < compactAll.indexOf('example.com'))
const compactPicked = lib.renderSignature(data, { ...lib.DEFAULT_STYLE, template: 'compactLine', fieldOrder: 'website,email' })
assert.ok(!compactPicked.includes('tel:'), 'Compact Line leaves out a phone that is switched off')
assert.ok(compactPicked.indexOf('example.com') < compactPicked.indexOf('mailto:'), 'Compact Line keeps your order')

const nameless = lib.renderSignature({ ...data, name: ' ', title: '', company: '' }, { ...lib.DEFAULT_STYLE, template: 'compactLine', fieldOrder: 'phone' })
assert.ok(nameless.includes('tel:'))
assert.ok(!nameless.includes('&nbsp;&nbsp;'))
assert.doesNotMatch(lib.exportPlainText({ ...data, mobile: '  ', cta: { text: '  ', url: 'https://example.test' } }), /^(Mobile:|: )/m)
const text = lib.exportPlainText(data)
assert.ok(text.includes('A & B <Studio>\nOwner · Studio'))
assert.ok(text.includes(data.phone))
assert.ok(text.includes(`Mobile: ${data.mobile}`))
assert.ok(!text.includes('<table'))
// The text copy leaves out the contact lines you switched off, and keeps your order, like the signature does.
const pickedText = lib.exportPlainText(data, { ...lib.DEFAULT_STYLE, fieldOrder: 'mobile,phone' })
assert.ok(pickedText.includes(`\nMobile: ${data.mobile}\n${data.phone}`), 'text keeps your order')
for (const hidden of [data.email, data.address]) assert.ok(!pickedText.includes(hidden), `text leaves out ${hidden}`)
assert.equal(lib.exportPlainText(data, lib.DEFAULT_STYLE), text, 'every line on: same text as before')
// Hosted icons replace favicons; custom icons and old saved styles still work.
assert.equal(lib.normalizeStyle({}).iconColor, 'brand')
assert.equal(lib.normalizeStyle({ iconColor: '#087F79', iconShape: 'plain' }).iconShape, 'plain')
assert.throws(() => lib.normalizeStyle({ iconColor: 'red' }))
assert.throws(() => lib.normalizeStyle({ iconColor: '#fff' }))
const social = { ...data, socials: { instagram: 'instagram.com/example', x: 'icon:https://host.test/x.png|x.com/example' } }
const hostedUrl = 'https://raw.githubusercontent.com/o/r/abc/uploads/ig.png'
const withIcons = lib.renderSignature(social, lib.DEFAULT_STYLE, { [lib.iconKey('instagram', 'brand', lib.DEFAULT_STYLE.iconShape)]: hostedUrl })
assert.ok(withIcons.includes(`src="${hostedUrl}"`))
assert.ok(withIcons.includes('src="https://host.test/x.png"'))
assert.ok(!withIcons.includes('favicons'))
assert.ok(lib.renderSignature(social, lib.DEFAULT_STYLE).includes('favicons?domain=instagram.com'))
for (const network of lib.SOCIALS) assert.ok(lib.BRAND_GLYPHS[network.key]?.path, network.key)
assert.equal(lib.iconKey('yelp', '#AABBCC', 'circle'), 'yelp|#aabbcc|circle')

// Outlook copies start with a font every computer has. Fonts Windows lacks (Helvetica, Google Sans) switch to Arial.
const EVERY_COMPUTER = ['Arial', 'Verdana', 'Tahoma', "'Trebuchet MS'", 'Georgia', "'Times New Roman'", "'Courier New'"]
for (const [key, { stack, safe }] of Object.entries(lib.FONT_STACKS)) {
  const first = safe.split(',')[0].trim()
  assert.ok(EVERY_COMPUTER.includes(first), `${key}: the Outlook copy starts with ${first}`)
  if (!EVERY_COMPUTER.includes(stack.split(',')[0].trim())) assert.equal(first, 'Arial', `${key}: the Outlook copy must start with Arial`)
}

// The box: its color, how much shows through it, and its corners.
{
  const boxCell = (html) => /<td data-part="box"[^>]*>|<td[^>]*style="padding:\d+px;[^"]*"[^>]*>/.exec(html)?.[0] ?? ''
  const solid = lib.renderSignature(data, { ...lib.DEFAULT_STYLE, bgColor: '#0a7f79' }, {}, { marks: true })
  assert.match(boxCell(solid), /^<td data-part="box" bgcolor="#0a7f79" style="padding:12px;background-color:#0a7f79;">$/)
  const see = lib.renderSignature(data, { ...lib.DEFAULT_STYLE, bgColor: '#0a7f79', bgSeeThrough: 60 }, {}, { marks: true })
  // Old Outlook gets the color mixed with white; everyone else gets the real see-through color.
  assert.match(boxCell(see), /bgcolor="#9dccc9" style="padding:12px;background-color:#9dccc9;background-color:rgba\(10,127,121,0\.4\);"/)
  const clear = lib.renderSignature(data, { ...lib.DEFAULT_STYLE, bgColor: '#0a7f79', bgSeeThrough: 100 }, {}, { marks: true })
  assert.doesNotMatch(boxCell(clear), /background|bgcolor/)
  assert.doesNotMatch(lib.renderSignature(data, { ...lib.DEFAULT_STYLE, bgColor: '#0a7f79' }), /data-part/, 'copies carry no preview marks')
  // Straight corners stay straight in every layout, Card and Dark Card included.
  for (const template of templates) {
    const straight = lib.renderSignature(data, { ...lib.DEFAULT_STYLE, template, borderRadius: 0 }, {}, { marks: true })
    assert.doesNotMatch(boxCell(straight), /border-radius/, `${template}: straight corners`)
    const round = lib.renderSignature(data, { ...lib.DEFAULT_STYLE, template, borderRadius: 40 }, {}, { marks: true })
    assert.match(boxCell(round), /border-radius:40px;/, `${template}: round corners`)
  }
  // Signatures saved before this setting keep the rounded Card and Dark Card they had.
  assert.equal(lib.normalizeStyle({ template: 'darkCard', borderRadius: 0 }).borderRadius, 12)
  assert.equal(lib.normalizeStyle({ template: 'cardCentered', borderRadius: 4 }).borderRadius, 10)
  assert.equal(lib.normalizeStyle({ template: 'cesCard', borderRadius: 0 }).borderRadius, 0)
  assert.equal(lib.normalizeStyle({ template: 'darkCard', borderRadius: 0, bgSeeThrough: 0 }).borderRadius, 0)
  assert.throws(() => lib.normalizeStyle({ bgSeeThrough: 101 }))
  assert.throws(() => lib.normalizeStyle({ borderRadius: 41 }))
  // A layout pick rounds Card and Dark Card only when the corners are straight.
  assert.deepEqual(lib.pickLayout({ ...lib.DEFAULT_STYLE, borderRadius: 0 }, 'darkCard'), { template: 'darkCard', borderRadius: 12 })
  assert.deepEqual(lib.pickLayout({ ...lib.DEFAULT_STYLE, borderRadius: 4 }, 'cardCentered'), { template: 'cardCentered' })
  assert.deepEqual(lib.pickLayout({ ...lib.DEFAULT_STYLE, borderRadius: 0 }, 'cleanRows'), { template: 'cleanRows' })
  // A see-through Dark Card picks its text color for what really shows: dark text once it is mostly clear.
  const faded = lib.renderSignature(data, { ...lib.DEFAULT_STYLE, template: 'darkCard', bgSeeThrough: 90 })
  assert.ok(faded.includes('color:#111111'), 'a mostly clear Dark Card has dark text')
  // Sans Serif uses the device's own font, and Outlook copies start with Arial.
  assert.ok(lib.renderSignature(data, { ...lib.DEFAULT_STYLE, font: 'sansSerif' }).includes("font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;"))
  assert.ok(lib.renderSignature(data, { ...lib.DEFAULT_STYLE, font: 'sansSerif' }, {}, { safeFonts: true }).includes('font-family:Arial, Helvetica, sans-serif;'))
}

/* ---------- 3. What a mail app sees ---------- */

// The browser add-on rebuilds each signature from an allow-list (extension/content.js). Anything off the list is lost.
const addon = readFileSync(`${root}extension/content.js`, 'utf8')
const allowList = (name) => {
  const found = new RegExp(`const ${name} = new Set\\('([^']+)'\\.split\\(' '\\)\\)`).exec(addon)
  assert.ok(found, `extension/content.js has no ${name} list any more: update this test`)
  return new Set(found[1].split(' '))
}
const ADDON_TAGS = allowList('TAGS')
const ADDON_ATTRS = allowList('ATTRS')
// Tags that behave the same in every mail app. No div or p: Outlook adds its own space around them.
const EMAIL_TAGS = new Set(['table', 'tbody', 'tr', 'td', 'a', 'span', 'img', 'br'])
const PARENTS = { table: ['#root', 'td'], tbody: ['table'], tr: ['table', 'tbody'], td: ['tr'], a: ['td', 'span'], span: ['td', 'span', 'a'], img: ['td', 'a'], br: ['td', 'span', 'a'], '#text': ['td', 'span', 'a'] }
const VOID_TAGS = new Set(['img', 'br'])
const PARTS = new Set(['box', 'signoff', 'name', 'title', 'contact', 'photo', 'logo', 'icons', 'button', 'badge', 'banner', 'disclaimer'])
const LAYOUT_CSS = new Set(['float', 'position', 'max-width', 'min-width', 'max-height', 'flex', 'flex-direction', 'flex-wrap', 'grid', 'grid-template-columns', 'gap', 'columns', 'transform'])
const PIXELS = /^(?:0|\d+px)$/
const SPACING = /^(?:0|\d+px)(?: (?:0|\d+px)){0,3}$/
const SEPARATOR_ONLY = /^[\s·|/-]*$/
const GMAIL_LIMIT = 10000

const decode = (value) => value.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
const bareAmpersand = (value) => /&(?![a-z]+;|#\d+;)/i.test(value)

function parseStyle(tag, text = '', say) {
  const style = {}
  for (const declaration of text.split(';')) {
    if (!declaration.trim()) continue
    const colon = declaration.indexOf(':')
    const name = declaration.slice(0, colon).trim().toLowerCase()
    const value = declaration.slice(colon + 1).trim()
    if (colon < 1 || !value) say(`<${tag}> has a broken style "${declaration}"`)
    // A see-through color follows its solid fallback (for old Outlook). Kept apart so both get checked.
    else if (name === 'background-color' && /^rgba\(/i.test(value) && style[name]) style['background-alpha'] = value
    else style[name] = value
  }
  return style
}

/** A small HTML reader: enough to see the tree a mail app builds from the signature, and every slip in it. */
function parseHtml(html, say) {
  const top = { tag: '#root', attrs: {}, style: {}, children: [], parent: null }
  const token = /<\/([a-z][a-z\d]*)>|<([a-z][a-z\d]*)((?:\s+[a-z][a-z-]*="[^"]*")*)\s*(\/?)>|([^<]+)/giy
  let node = top
  for (let at = 0; at < html.length;) {
    token.lastIndex = at
    const match = token.exec(html)
    if (!match) { say(`broken tag near "${html.slice(at, at + 48)}"`); return top }
    at = token.lastIndex
    const [, close, open, attrText, selfClosing, text] = match
    if (text !== undefined) { node.children.push({ tag: '#text', text, parent: node }); continue }
    if (close) {
      if (close.toLowerCase() !== node.tag) { say(`</${close}> while <${node.tag}> is still open`); return top }
      node = node.parent
      continue
    }
    const tag = open.toLowerCase()
    const attrs = {}
    for (const [, name, value] of attrText.matchAll(/([a-z][a-z-]*)="([^"]*)"/gi)) {
      const key = name.toLowerCase()
      if (Object.hasOwn(attrs, key)) say(`<${tag}> has ${key} twice`)
      attrs[key] = value
    }
    const element = { tag, attrs, style: parseStyle(tag, attrs.style, say), children: [], parent: node }
    node.children.push(element)
    if (VOID_TAGS.has(tag)) continue
    if (selfClosing) say(`<${tag} /> cannot close itself`)
    node = element
  }
  if (node !== top) say(`<${node.tag}> is never closed`)
  return top
}

function* everyNode(node) {
  for (const child of node.children ?? []) { yield child; yield* everyNode(child) }
}

/** The tree as text without preview marks. A span that only held a mark drops out, since it changes nothing on screen. */
function outline(node) {
  if (node.tag === '#text') return node.text
  const inner = node.children.map(outline).join('')
  const attrs = Object.entries(node.attrs).filter(([name]) => name !== 'data-part')
  if (node.tag === '#root' || (node.tag === 'span' && !attrs.length)) return inner
  const open = `<${node.tag}${attrs.map(([name, value]) => ` ${name}="${value}"`).join('')}>`
  return VOID_TAGS.has(node.tag) ? open : `${open}${inner}</${node.tag}>`
}
const sameOnScreen = (a, b) => outline(parseHtml(a, () => {})) === outline(parseHtml(b, () => {}))
const textOf = (node) => node.tag === '#text' ? node.text : node.children.map(textOf).join('')
function nearestPart(node) {
  for (let at = node; at && at.tag !== '#root'; at = at.parent) if (at.attrs['data-part']) return at.attrs['data-part']
  return ''
}
function describe(node) {
  if (node.tag === '#text') return decode(node.text).trim() ? `the text "${decode(node.text).trim()}"` : 'a spacer'
  if (node.tag === 'img') return `the picture "${decode(node.attrs.alt ?? '')}"`
  return `a <${node.tag}> with "${decode(textOf(node)).trim()}"`
}

/**
 * Everything in one signature that a mail app would show wrong, drop, or block.
 * family: the one font stack every text must use. marks: preview copy. partOf and textPart: which part a click must open.
 */
function emailProblems(html, { family, marks = false, partOf, textPart }) {
  const problems = []
  const say = (message) => problems.push(message)
  for (const word of ['undefined', 'NaN', '[object', 'Infinity', 'null']) if (html.includes(word)) say(`contains "${word}"`)
  if (/>\s+</.test(html) || /[\r\n\t]/.test(html)) say('has spaces or line breaks between tags, which Gmail counts')
  if (/<(?:style|script|link|meta|div|p)\b/i.test(html)) say('has a style, script, link, meta, div or p tag')
  const opened = (html.match(/<table\b/gi) ?? []).length
  const closed = (html.match(/<\/table>/gi) ?? []).length
  if (opened !== closed) say(`opens ${opened} tables but closes ${closed}`)
  const top = parseHtml(html, say)
  const outer = top.children[0]
  if (top.children.length !== 1 || outer?.tag !== 'table') say('is not one outer table')
  const outerWidth = Number(outer?.attrs?.width) || 0

  for (const node of everyNode(top)) {
    const where = node.tag === '#text' ? describe(node) : `<${node.tag}>`
    if (!PARENTS[node.tag]) say(`uses <${node.tag}>: tables only`)
    else if (!PARENTS[node.tag].includes(node.parent.tag)) say(`${where} sits inside <${node.parent.tag}>`)

    if (node.tag === '#text') {
      if (bareAmpersand(node.text)) say(`${where} has a bare &`)
      const words = decode(node.text).trim()
      const chain = []
      for (let at = node.parent; at.tag !== '#root'; at = at.parent) { chain.push(at); if (at.tag === 'td') break }
      const pick = (name) => chain.find((at) => at.style[name] !== undefined)?.style[name]
      const missing = (words ? ['font-family', 'font-size', 'line-height', 'color'] : ['font-size', 'line-height']).filter((name) => !pick(name))
      if (missing.length) say(words ? `${where} has no ${missing.join(', ')}` : `a spacer has no ${missing.join(' or ')}, so mail apps make it taller`)
      if (words && /^#(?:0{3}|0{6}|f{3}|f{6})$/i.test(pick('color') ?? '')) say(`${where} is pure black or white, which dark mode flips`)
      if (marks && words && !SEPARATOR_ONLY.test(words) && words !== 'Made with SigFree') {
        const part = nearestPart(node.parent)
        const wanted = textPart?.get(words)
        if (!part) say(`${where} has no preview mark, so a click on it opens nothing`)
        else if (wanted && part !== wanted) say(`${where} opens ${part} instead of ${wanted}`)
      }
      continue
    }

    const { tag, attrs, style } = node
    if (!EMAIL_TAGS.has(tag)) say(`uses <${tag}>: tables only`)
    if (!ADDON_TAGS.has(tag)) say(`uses <${tag}>, which the browser add-on removes`)
    for (const [name, value] of Object.entries(attrs)) {
      if (name === 'data-part') {
        if (!marks) say(`a copy carries data-part="${value}", which is for the preview only`)
        else if (!PARTS.has(value)) say(`data-part="${value}" is not a part the preview knows`)
        else if (tag === 'a') say(`data-part="${value}" sits on a link, and links ignore clicks in the preview`)
      } else if (name === 'class' || name === 'id') say(`<${tag}> has a ${name} attribute`)
      else if (!ADDON_ATTRS.has(name) && name !== 'role') say(`<${tag}> has ${name}, which the browser add-on removes`)
      if (bareAmpersand(value)) say(`<${tag} ${name}> has a bare &`)
    }
    for (const [name, value] of Object.entries(style)) {
      if (name === 'font-family') { if (value !== family) say(`font-family:${value} instead of ${family}`) }
      else if (name === 'font-size' || name === 'line-height') { if (!PIXELS.test(value)) say(`${name}:${value} is not whole pixels`) }
      else if (['width', 'height', 'border-radius', 'letter-spacing'].includes(name)) { if (!PIXELS.test(value)) say(`<${tag}> ${name}:${value} is not whole pixels`) }
      else if (name.startsWith('padding')) { if (!SPACING.test(value)) say(`<${tag}> ${name}:${value} is not whole pixels`) }
      else if (name.startsWith('margin')) { if (value !== '0') say(`<${tag}> ${name}:${value}, and Outlook drops margins`) }
      else if (/^border(?:-(?:top|right|bottom|left))?$/.test(name)) { if (!/^(?:0|\d+px solid #[\da-f]{6})$/i.test(value)) say(`<${tag}> ${name}:${value}`) }
      else if (name === 'color' || name === 'background-color') { if (!/^#[\da-f]{6}$/i.test(value)) say(`<${tag}> ${name}:${value} is not a 6 digit color`) }
      // Gmail drops the whole style for rgba with spaces (caniemail css-rgba), so commas only.
      else if (name === 'background-alpha') { if (!/^rgba\((?:\d{1,3},){3}(?:0?\.\d+|1)\)$/.test(value)) say(`<${tag}> see-through color ${value} is not rgba(r,g,b,a) with commas`) }
      else if (name === 'display') { if (value !== 'block') say(`<${tag}> display:${value}`) }
      else if (LAYOUT_CSS.has(name)) say(`<${tag}> uses ${name}, which Outlook ignores`)
      if (/url\s*\(|expression|@import|!important/i.test(value)) say(`<${tag}> ${name} uses url(), expression, @import or !important`)
    }
    for (const side of ['width', 'height']) {
      const attr = attrs[side]
      const css = style[side]
      if (attr !== undefined && !/^[1-9]\d*$/.test(attr)) say(`<${tag}> ${side}="${attr}" is not a whole number of pixels`)
      if (attr !== undefined && css !== undefined && css !== `${attr}px`) say(`<${tag}> ${side}="${attr}" but its style says ${side}:${css}`)
      if (attr === undefined && css !== undefined && (side === 'width' || tag === 'img')) say(`<${tag}> has its ${side} only in its style, and Outlook reads the ${side} attribute`)
    }
    if (outerWidth && Number(attrs.width) > outerWidth) say(`<${tag}> is ${attrs.width}px wide inside a ${outerWidth}px signature`)
    if (attrs.bgcolor !== undefined && attrs.bgcolor.toLowerCase() !== (style['background-color'] ?? '').toLowerCase()) say(`bgcolor="${attrs.bgcolor}" but its style says ${style['background-color']}`)
    if (style['background-color'] && attrs.bgcolor === undefined) say(`<${tag}> has background-color without bgcolor, so old Outlook shows no color`)
    if (attrs.align !== undefined && !['left', 'center', 'right'].includes(attrs.align)) say(`align="${attrs.align}"`)
    if (attrs.valign !== undefined && !['top', 'middle', 'bottom'].includes(attrs.valign)) say(`valign="${attrs.valign}"`)

    if (tag === 'table') {
      for (const name of ['cellpadding', 'cellspacing', 'border']) if (attrs[name] !== '0') say(`a table without ${name}="0"`)
      if (style['table-layout'] === 'fixed' && attrs.width) {
        for (const tr of node.children) {
          const cells = (tr.children ?? []).filter((child) => child.tag === 'td')
          if (!cells.length || !cells.every((td) => td.attrs.width)) continue
          const sum = cells.reduce((total, td) => total + Number(td.attrs.width), 0)
          if (sum !== Number(attrs.width)) say(`columns add up to ${sum}px in a ${attrs.width}px table`)
        }
      }
    }
    if (tag === 'td') {
      const content = node.children.find((child) => child.tag !== 'table')
      if (content && attrs.style === undefined) say(`the cell holding ${describe(content)} has no inline style`)
      if (style['word-wrap'] && Number(attrs.width) < 140) say(`the text column is only ${attrs.width}px wide`)
    }
    if (tag === 'img') {
      const src = decode(attrs.src ?? '')
      const name = attrs.alt?.trim() ? `"${decode(attrs.alt)}"` : src.split('/').pop()
      if (!/^https:\/\//i.test(src)) say(`picture ${name} uses ${src.slice(0, 24)}, not a hosted https link`)
      if (/\.(?:svg|webp)(?:[?#]|$)/i.test(src)) say(`picture ${name} is SVG or WebP, which Gmail and Outlook do not show`)
      for (const side of ['width', 'height']) if (!attrs[side]) say(`picture ${name} has no ${side} attribute`)
      if (style.display !== 'block') say(`picture ${name} is not display:block, so a gap shows under it`)
      if (style.border !== '0') say(`picture ${name} has no border:0, so a linked picture gets a blue border`)
      if (attrs.alt === undefined) say(`picture ${name} has no alt text`)
      else if (!attrs.alt.trim() && node.parent.tag === 'a') say(`linked picture ${name} has empty alt text, so with pictures off the link shows nothing`)
      if (marks && partOf) {
        const wanted = src.startsWith('https://www.google.com/s2/favicons') ? 'icons' : partOf.get(src)
        const part = nearestPart(node)
        if (!part) say(`picture ${name} has no preview mark, so a click on it opens nothing`)
        else if (wanted && part !== wanted) say(`picture ${name} opens ${part} instead of ${wanted}`)
      }
    }
    if (tag === 'a') {
      const href = decode(attrs.href ?? '')
      if (!/^(?:https:\/\/|mailto:|tel:)/i.test(href)) say(`link ${href || '(empty)'} is not https, mailto or tel`)
      if (attrs.target !== undefined && attrs.rel !== 'noopener noreferrer') say(`link ${href} opens a new tab without rel="noopener noreferrer"`)
      const words = decode(textOf(node)).trim()
      if (words && !style.color) say(`link "${words}" has no color of its own, so mail apps paint it blue`)
    }
  }
  return problems
}

// The checker itself must catch each kind of slip, or a pass below means nothing.
const ARIAL = lib.FONT_STACKS.arial.stack
const sampleCell = (style) => `<table ${TABLE}><tr><td style="${style}">Hi</td></tr></table>`
const good = `font-family:${ARIAL};font-size:13px;line-height:20px;color:#111111;`
const picture = (attrs) => `<table ${TABLE}><tr><td width="20" style="width:20px;"><img ${attrs} /></td></tr></table>`
const goodPicture = 'src="https://host.test/a.png" width="20" height="20" alt="A" style="display:block;width:20px;height:20px;border:0;"'
assert.deepEqual(emailProblems(sampleCell(good), { family: ARIAL }), [])
assert.deepEqual(emailProblems(picture(goodPicture), { family: ARIAL }), [])
const slips = [
  [`<div style="${good}">Hi</div>`, {}, 'tables only'],
  [`<table ${TABLE}><tr><td style="display:flex;${good}">Hi</td></tr></table>`, {}, 'display:flex'],
  [`<table ${TABLE}><tr><td class="sig" style="${good}">Hi</td></tr></table>`, {}, 'class attribute'],
  [`<style>td{color:red}</style>${sampleCell(good)}`, {}, 'style, script'],
  [`<table ${TABLE}><tr><td>Hi</td></tr></table>`, {}, 'has no inline style'],
  [sampleCell(good.replace('line-height:20px', 'line-height:1.5')), {}, 'line-height:1.5 is not whole pixels'],
  [sampleCell(good.replace('line-height:20px', 'line-height:1.2em')), {}, 'line-height:1.2em is not whole pixels'],
  [sampleCell(good.replace('font-size:13px;', '')), {}, 'has no font-size'],
  [sampleCell(good.replace(`font-family:${ARIAL};`, '')), {}, 'has no font-family'],
  [sampleCell(good.replace(ARIAL, "'Google Sans', Arial, Helvetica, sans-serif")), {}, "font-family:'Google Sans'"],
  [sampleCell(good).replace('>Hi<', '>Hi undefined<'), {}, 'contains "undefined"'],
  [sampleCell(good).replace('</table>', ''), {}, 'never closed'],
  [`<table ${TABLE}><tr><td style="${good}"><span style="color:#111111;">Hi</td></span></tr></table>`, {}, 'while <span> is still open'],
  [`<table ${TABLE}><tr><td data-part="name" style="${good}">Hi</td></tr></table>`, {}, 'for the preview only'],
  [sampleCell(good), { marks: true }, 'has no preview mark'],
  [picture(goodPicture.replace(' height="20"', '')), {}, 'has no height attribute'],
  [picture(goodPicture.replace(' alt="A"', '')), {}, 'has no alt text'],
  [picture(goodPicture.replace('https://host.test/a.png', 'data:image/png;base64,aGVsbG8=')), {}, 'not a hosted https link'],
  [picture(goodPicture.replace('https://host.test/a.png', 'blob:https://host.test/1')), {}, 'not a hosted https link'],
  [picture(goodPicture.replace('display:block;', '')), {}, 'not display:block'],
]
for (const [html, options, expected] of slips) {
  const problems = emailProblems(html, { family: ARIAL, ...options })
  assert.ok(problems.some((problem) => problem.includes(expected)), `the checker missed "${expected}" in ${html}\nIt said: ${problems.join(' | ') || 'nothing'}`)
}
assert.ok(!sameOnScreen(sampleCell(good), sampleCell(good.replace('13px', '14px'))))
assert.ok(sameOnScreen(sampleCell(good), sampleCell(good).replace('>Hi<', '><span data-part="name">Hi</span><')))

// Pictures as SigFree hosts them, with the sizes the app measured. Phone numbers are made up.
const sha = 'c0ffee'.padEnd(40, '0')
const hosted = (name) => `https://cdn.jsdelivr.net/gh/sigfree/pictures@${sha}/uploads/${name.padEnd(64, '0')}.png`
const photo = hosted('photo')
const logo = hosted('logo')
const banner = hosted('banner')
const written = hosted('written')
const customIcon = hosted('xicon')
const sizes = { [photo]: { w: 160, h: 160 }, [logo]: { w: 400, h: 200 }, [banner]: { w: 1040, h: 260 }, [written]: { w: 360, h: 120 } }
const icons = Object.fromEntries(['instagram', 'facebook', 'google'].flatMap((key) =>
  ['square', 'rounded', 'circle', 'plain'].map((shape) => [lib.iconKey(key, 'brand', shape), hosted(`${key}${shape}`)])))
// Yelp has no hosted icon yet, so it shows the website icon Google serves. X uses your own icon.
const everyday = {
  ...lib.WORK_PRESET.build(),
  signoff: 'Thanks,', phone: '(973) 555-0100', mobile: '(973) 555-0101', address: 'Anytown, USA',
  photoUrl: photo, logoUrl: logo, disclaimer: 'Please do not share this email.',
  socials: { instagram: 'https://www.instagram.com/example', facebook: 'https://www.facebook.com/example', google: 'https://g.page/r/example', yelp: 'https://www.yelp.com/biz/example', x: `icon:${customIcon}|x.com/example` },
}
const busy = {
  ...everyday, pronouns: 'they/them', tagline: 'Design studio in Anytown', handwrittenUrl: written,
  banner: { imageUrl: banner, linkUrl: 'https://example.com/book' }, badge: { enabled: true, text: 'Insured' }, watermark: true,
}
const partOf = new Map([[photo, 'photo'], [logo, 'logo'], [banner, 'banner'], [written, 'name'], [customIcon, 'icons'], ...Object.values(icons).map((url) => [url, 'icons'])])
const textPart = new Map([[busy.signoff, 'signoff'], [busy.name, 'name'], [busy.tagline, 'title'], [busy.phone, 'contact'], [busy.mobile, 'contact'],
  [busy.email, 'contact'], [busy.address, 'contact'], [busy.cta.text, 'button'], [busy.badge.text, 'badge'], [busy.disclaimer, 'disclaimer']])
const VARIANTS = {
  defaults: {},
  labels: { labelStyle: 'word', divider: true, showBorder: true, borderRadius: 8, bgColor: '#f7f7f5', separator: 'pipe', font: 'helvetica' },
  small: { labelStyle: 'letter', separator: 'none', iconShape: 'plain', photoShape: 'circle', logoShape: 'square', photoPosition: 'top', logoPosition: 'right', signatureWidth: 320, lineSpacing: 110, baseSize: 10, padding: 0, font: 'googleSans' },
  clearBox: { bgSeeThrough: 100 },
  seeThrough: { bgColor: '#0a7f79', bgSeeThrough: 60, showBorder: true, borderRadius: 40, font: 'sansSerif' },
  large: { photoPosition: 'right', logoPosition: 'bottom', signatureWidth: 720, lineSpacing: 200, baseSize: 18, nameSize: 32, titleSize: 22, iconSize: 36, iconGap: 0, nameBold: false, photoSize: 160, logoSize: 200, pictureGap: 40, padding: 32, showBorder: true, borderWidth: 6, borderRadius: 24, iconShape: 'square', font: 'georgia' },
}
const styleFor = (template, extra = {}) => ({ ...lib.DEFAULT_STYLE, ...lib.WORK_PRESET.style, template, ...extra })

const found = new Map()
let checked = 0
function record(template, where, problems) {
  for (const problem of problems) {
    const key = `${lib.TEMPLATE_META[template].label}: ${problem}`
    const seen = found.get(key)
    if (seen) seen.count += 1
    else found.set(key, { count: 1, where })
  }
}
function check(template, where, html, expect) {
  checked += 1
  record(template, where, emailProblems(html, expect))
}

for (const template of templates) {
  for (const [variant, extra] of Object.entries(VARIANTS)) {
    const style = styleFor(template, extra)
    const stacks = lib.FONT_STACKS[style.font]
    const plain = lib.renderSignature(busy, style, icons, { sizes })
    const outlook = lib.renderSignature(busy, style, icons, { sizes, safeFonts: true })
    const preview = lib.renderSignature(busy, style, icons, { sizes, marks: true })
    check(template, variant, plain, { family: stacks.stack })
    check(template, `${variant}, Outlook copy`, outlook, { family: stacks.safe })
    check(template, `${variant}, preview`, preview, { family: stacks.stack, marks: true, partOf, textPart })
    const problems = []
    if (preview.replace(/ data-part="[a-z]+"/g, '') !== plain) problems.push('the preview differs from the copy by more than its marks')
    if (outlook.split(stacks.safe).join('|') !== plain.split(stacks.stack).join('|')) problems.push('the Outlook copy differs by more than its fonts')
    const longest = Math.max(plain.length, outlook.length)
    if (longest >= GMAIL_LIMIT) problems.push(`a signature with everything on is ${longest} characters, over Gmail's ${GMAIL_LIMIT}`)
    record(template, variant, problems)
  }
  for (const [font, stacks] of Object.entries(lib.FONT_STACKS)) {
    for (const safeFonts of [false, true]) {
      const html = lib.renderSignature(busy, styleFor(template, { font }), icons, { sizes, safeFonts })
      check(template, `${stacks.label}${safeFonts ? ', Outlook copy' : ''}`, html, { family: safeFonts ? stacks.safe : stacks.stack })
    }
  }
  // A normal signature stays under 8,000 characters (golden rule 15), in every font.
  for (const font of Object.keys(lib.FONT_STACKS)) {
    for (const safeFonts of [false, true]) {
      const html = lib.renderSignature(everyday, styleFor(template, { font }), icons, { sizes, safeFonts })
      check(template, `everyday, ${font}${safeFonts ? ', Outlook copy' : ''}`, html, { family: lib.FONT_STACKS[font][safeFonts ? 'safe' : 'stack'] })
      if (html.length >= 8000) record(template, `everyday, ${font}`, [`an everyday signature is ${html.length} characters, over the 8,000 target`])
    }
  }
}

// Text that looks like code stays text, and links keep their meaning.
const hostile = {
  ...lib.DEFAULT_DATA,
  name: 'Tom "T" <b>Bold</b> & Co', title: '<script>alert(1)</script>', company: "O'Brien & Sons",
  website: 'https://host.test/?a=1&b="2"', socials: { instagram: 'https://www.instagram.com/x?y=1&z=2' },
  cta: { text: 'Book <now>', url: 'https://host.test/book?a=1&b=2' }, disclaimer: '</td></tr></table><img src=x onerror=alert(1)>',
}
for (const template of templates) {
  const html = lib.renderSignature(hostile, styleFor(template), icons)
  check(template, 'odd text', html, { family: lib.FONT_STACKS.arial.stack })
  const shown = decode(html.replace(/<[^>]*>/g, ''))
  for (const value of [hostile.name, hostile.disclaimer, hostile.cta.text]) {
    if (!shown.includes(value)) record(template, 'odd text', [`does not show "${value}" as text`])
  }
}

if (found.size) {
  const lines = [...found].map(([key, { count, where }]) => `- ${key} (${count} ${count === 1 ? 'copy' : 'copies'}, first in: ${where})`)
  console.error(`${lines.join('\n')}\nFAIL: ${found.size} email problems in ${checked} signatures`)
  process.exit(1)
}
console.log(`PASS: ${templates.length} layouts, ${checked} signatures read as a mail app sees them, input checks, layout math, picture positions, contact lines, hosted icons, and plain text`)
