import type { FieldKey, ImageShape, PicturePosition, RenderOptions, SignatureData, SignaturePart, StyleOpts, TemplateId } from '../types'
import { FIELD_LABELS, FONT_STACKS, ICON_RADII, IMAGE_RADII, LAYOUT_CORNERS, SEPARATORS } from '../types'
import { SOCIALS, iconKey, parseSocialValue } from './icons'
import type { IconUrls } from './icons'
import { normalizeData, normalizeImageUrl, normalizeStyle, normalizeUrl, parseFieldOrder } from './validation'

/**
 * Builds the signature as HTML that survives every mail app. The rules, each one learned
 * from a mail app that breaks without it (docs/research/mail-clients-2026-11.md):
 * - tables only, styles written on each cell, no style block and no classes
 * - every text cell carries its own font, size, line height in pixels and color
 * - every picture carries a whole-number width and height
 * - buttons and icon rows are table cells, because old Outlook ignores padding and margins on links
 * - no background unless you pick one, so dark mode does not show a white box
 * - no spaces between tags, because Gmail counts every character toward its 10,000 limit
 */

export function esc(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const TABLE = 'cellpadding="0" cellspacing="0" border="0" role="presentation"'
type Align = 'left' | 'center' | 'right'

interface Ctx {
  d: SignatureData
  s: StyleOpts
  icons: IconUrls
  o: RenderOptions
  family: string
  /** Pixels the layout may fill, inside the padding and border. */
  width: number
}

/** The colors one block of text uses. Layouts on a colored surface swap in a readable set. */
interface Tone { name: string; text: string; muted: string; link: string; line: string }

const tone = (c: Ctx): Tone => ({ name: c.s.nameColor, text: c.s.textColor, muted: c.s.mutedColor, link: c.s.linkColor, line: c.s.dividerColor })

/** Near white on dark colors, near black on light ones. */
function onColor(hex: string): string {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.6 ? '#111111' : '#fefefe'
}

/** The color a box shows on a white page when part of the page shows through it. */
function mixWhite(hex: string, seeThrough: number): string {
  const keep = 1 - seeThrough / 100
  return '#' + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * keep + 255 * (1 - keep)).toString(16).padStart(2, '0')).join('')
}

/**
 * The box color. A see-through color is written twice: a solid mix with white first, for old Outlook on
 * Windows (no see-through colors), then rgba() with commas, which Gmail, Apple Mail and Outlook.com read.
 */
function boxFill(hex: string, seeThrough: number): { solid: string; css: string } | null {
  if (!hex || seeThrough >= 100) return null
  if (seeThrough <= 0) return { solid: hex, css: `background-color:${hex};` }
  const solid = mixWhite(hex, seeThrough)
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
  return { solid, css: `background-color:${solid};background-color:rgba(${r},${g},${b},${(100 - seeThrough) / 100});` }
}

function toneOn(background: string): Tone {
  const text = onColor(background)
  const dark = text === '#fefefe'
  return { name: text, text, muted: dark ? '#c9ced6' : '#4b5563', link: text, line: dark ? '#3a4150' : '#d1d5db' }
}

const lineHeight = (c: Ctx, size: number) => Math.round(size * c.s.lineSpacing / 100)
const font = (c: Ctx, size: number, color: string, extra = '') =>
  `margin:0;font-family:${c.family};font-size:${size}px;line-height:${lineHeight(c, size)}px;color:${color};${extra}`
const mark = (c: Ctx, name: SignaturePart) => c.o.marks ? ` data-part="${name}"` : ''
const alignAttr = (align: Align) => align === 'left' ? '' : ` align="${align}"`
const cell = (c: Ctx, name: SignaturePart | '', align: Align, style: string) =>
  `${name ? mark(c, name) : ''}${alignAttr(align)} style="${style}${align === 'left' ? '' : `text-align:${align};`}"`
const row = (attrs: string, inner: string) => `<tr><td${attrs}>${inner}</td></tr>`
const gap = (height: number) => height > 0 ? `<tr><td height="${height}" style="font-size:${height}px;line-height:${height}px;">&nbsp;</td></tr>` : ''
/** A nested table with space above it, or nothing when the table is empty. */
const block = (inner: string, top: number, align: Align = 'left') => inner ? row(`${alignAttr(align)} style="padding-top:${top}px;"`, inner) : ''
const displayUrl = (raw: string) => raw.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')
const separator = (s: StyleOpts) => { const { mark: sign } = SEPARATORS[s.separator]; return sign ? ` ${sign} ` : ' ' }
const role = (c: Ctx) => [c.d.title.trim(), c.d.company.trim()].filter(Boolean).join(separator(c.s))

function rule(width: number, height: number, color: string, align: Align): string {
  return `<table ${TABLE} width="${width}"${alignAttr(align)} style="width:${width}px;"><tr><td height="${height}" bgcolor="${color}" style="height:${height}px;background-color:${color};font-size:${height}px;line-height:${height}px;">&nbsp;</td></tr></table>`
}

function image(c: Ctx, url: string, width: number, alt: string, shape: ImageShape | number, name: SignaturePart): string {
  const size = c.o.sizes?.[url]
  const height = size && size.w > 0 ? Math.max(1, Math.round(width * size.h / size.w)) : 0
  const radius = typeof shape === 'number' ? shape : shape === 'circle' ? Math.round(Math.min(width, height || width) / 2) : IMAGE_RADII[shape](width)
  return `<img src="${esc(url)}" width="${width}"${height ? ` height="${height}"` : ''} alt="${esc(alt)}"${mark(c, name)} style="display:block;width:${width}px;height:${height ? `${height}px` : 'auto'};border:0;${radius ? `border-radius:${radius}px;` : ''}" />`
}

/** A picture inside its own small table, so it can sit left, centered or right in any mail app. */
const framed = (inner: string, align: Align) => `<table ${TABLE}${alignAttr(align)}><tr><td style="padding:0;vertical-align:top;">${inner}</td></tr></table>`

function handwritten(c: Ctx): string {
  return c.d.handwrittenUrl ? image(c, c.d.handwrittenUrl, 180, c.d.name, 0, 'name') : ''
}

/** Hand-written picture, name, title line and tagline. */
function headRows(c: Ctx, t: Tone, align: Align): string {
  const { d, s } = c
  const pronouns = d.pronouns.trim()
  const written = handwritten(c)
  const title = role(c)
  return (written ? row(`${alignAttr(align)} style="padding-bottom:4px;"`, align === 'left' ? written : framed(written, align)) : '')
    + row(cell(c, 'name', align, font(c, s.nameSize, t.name, s.nameBold ? 'font-weight:bold;' : '')),
      esc(d.name) + (pronouns ? ` <span style="font-weight:normal;font-size:${s.baseSize}px;color:${t.muted};">(${esc(pronouns)})</span>` : ''))
    + (title ? row(cell(c, 'title', align, font(c, s.titleSize, t.muted)), esc(title)) : '')
    + (d.tagline.trim() ? row(cell(c, 'title', align, font(c, s.baseSize, t.muted)), esc(d.tagline.trim())) : '')
}

function contactRows(c: Ctx, t: Tone, align: Align): string {
  const { d, s } = c
  const tel = (value: string) => normalizeUrl(`tel:${value.replace(/[^\d+]/g, '')}`)
  const link = (href: string, text: string, color: string, bold = false) =>
    href ? `<a href="${esc(href)}" style="color:${color};text-decoration:none;${bold ? 'font-weight:bold;' : ''}">${esc(text)}</a>` : esc(text)
  const value: Record<FieldKey, () => string> = {
    phone: () => link(tel(d.phone), d.phone.trim(), t.text),
    mobile: () => link(tel(d.mobile), d.mobile.trim(), t.text),
    email: () => link(normalizeUrl(d.email), d.email.trim(), t.text),
    website: () => link(normalizeUrl(d.website), displayUrl(d.website), t.link, true),
    address: () => `<span style="color:${t.muted};">${esc(d.address.trim())}</span>`,
  }
  return parseFieldOrder(s.fieldOrder).filter(key => d[key].trim()).map(key => {
    const label = s.labelStyle === 'none' ? '' : `<span style="color:${t.muted};">${FIELD_LABELS[key][s.labelStyle === 'letter' ? 'letter' : 'label']}</span>&nbsp; `
    return row(cell(c, 'contact', align, font(c, s.baseSize, t.text)), label + value[key]())
  }).join('')
}

/** One icon per cell with an empty cell between icons: margins on links are not reliable in Outlook. */
function socialsTable(c: Ctx, align: Align): string {
  const { d, s, icons } = c
  const cells = SOCIALS.flatMap(network => {
    const parsed = parseSocialValue(network, d.socials[network.key] ?? '')
    if (!parsed) return []
    const hosted = parsed.custom ? '' : icons[iconKey(network.key, s.iconColor, s.iconShape)]
    // Drawn icons already carry their shape, so only fallback website icons get rounded here.
    const radius = hosted ? 0 : ICON_RADII[s.iconShape](s.iconSize)
    const img = `<img src="${esc(normalizeImageUrl(hosted || parsed.iconUrl))}" width="${s.iconSize}" height="${s.iconSize}" alt="${esc(network.label)}" style="display:block;width:${s.iconSize}px;height:${s.iconSize}px;border:0;${radius ? `border-radius:${radius}px;` : ''}" />`
    return [`<td width="${s.iconSize}" style="width:${s.iconSize}px;"><a href="${esc(parsed.profileUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">${img}</a></td>`]
  })
  if (!cells.length) return ''
  const spacer = s.iconGap ? `<td width="${s.iconGap}" style="width:${s.iconGap}px;font-size:0;line-height:0;">&nbsp;</td>` : ''
  return `<table ${TABLE}${mark(c, 'icons')}${alignAttr(align)}><tr>${cells.join(spacer)}</tr></table>`
}

/** Color and padding sit on the cell, not the link, so the button keeps its shape in Outlook. */
function buttonTable(c: Ctx, align: Align, colors?: { bg: string; fg: string }): string {
  const { d, s } = c
  const text = d.cta.text.trim()
  const url = normalizeUrl(d.cta.url)
  if (!text || !url) return ''
  const bg = colors?.bg ?? s.buttonColor
  const fg = colors?.fg ?? s.buttonTextColor
  return `<table ${TABLE}${mark(c, 'button')}${alignAttr(align)}><tr><td bgcolor="${bg}" style="background-color:${bg};border-radius:${s.buttonRadius}px;padding:${s.buttonPadY}px ${s.buttonPadX}px;"><a href="${esc(url)}" target="_blank" rel="noopener noreferrer" style="${font(c, s.buttonSize, fg, 'font-weight:bold;text-decoration:none;')}">${esc(text)}</a></td></tr></table>`
}

function badgeTable(c: Ctx, align: Align, color = c.s.accent): string {
  const text = c.d.badge.text.trim()
  if (!c.d.badge.enabled || !text) return ''
  return `<table ${TABLE}${mark(c, 'badge')}${alignAttr(align)}><tr><td style="border:1px solid ${color};border-radius:999px;padding:3px 12px;margin:0;font-family:${c.family};font-size:10px;line-height:14px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:${color};">${esc(text)}</td></tr></table>`
}

interface StackOptions {
  align?: Align
  tone?: Tone
  /** Leave out the name block, the contact lines, or the icons, badge and button. */
  head?: boolean
  contacts?: boolean
  extras?: boolean
  /** A layout's own mark between the name block and the contact lines. */
  divider?: string
  button?: { bg: string; fg: string }
  badgeColor?: string
}

/** The rows almost every layout shows, top to bottom. */
function stack(c: Ctx, options: StackOptions = {}): string {
  const align = options.align ?? 'left'
  const t = options.tone ?? tone(c)
  const head = options.head !== false
  const contacts = options.contacts !== false
  let between = ''
  if (head && contacts) {
    between = options.divider !== undefined ? options.divider
      : c.s.divider ? gap(6) + `<tr><td height="6" style="border-top:1px solid ${t.line};font-size:6px;line-height:6px;">&nbsp;</td></tr>`
        : gap(6)
  }
  return (head ? headRows(c, t, align) : '')
    + between
    + (contacts ? contactRows(c, t, align) : '')
    + (options.extras === false ? '' : block(socialsTable(c, align), 10, align) + block(badgeTable(c, align, options.badgeColor), 10, align) + block(buttonTable(c, align, options.button), 12, align))
}

const sized = (width: number, inner: string) => `<table ${TABLE} width="${width}" style="width:${width}px;">${inner}</table>`

/* ------------------------------ layouts ------------------------------ */

/** Space the Photo Card needs for its side pictures plus a readable text column. */
function cardSides(d: SignatureData, s: StyleOpts) {
  const items = [
    { url: d.photoUrl, alt: d.name, position: s.photoPosition, size: s.photoSize, shape: s.photoShape, part: 'photo' as const },
    { url: d.logoUrl, alt: d.company, position: s.logoPosition, size: s.logoSize, shape: s.logoShape, part: 'logo' as const },
  ].filter(item => item.url)
  const side = (position: PicturePosition) => Math.max(0, ...items.filter(item => item.position === position).map(item => item.size + s.pictureGap))
  return { items, left: side('left'), right: side('right') }
}

// Explicit pixel widths survive signature editors that shrink percentage tables.
function tplCesCard(c: Ctx): string {
  const { d, s, width } = c
  const { items, left: leftWidth, right: rightWidth } = cardSides(d, s)
  const textWidth = width - leftWidth - rightWidth
  const pictures = (position: PicturePosition) => {
    const list = items.filter(item => item.position === position)
    if (!list.length) return ''
    const vertical = position === 'left' || position === 'right'
    const cells = list.map((item, index) => {
      const last = index === list.length - 1
      const padding = last ? '0' : vertical ? `0 0 ${s.pictureGap}px 0` : `0 ${s.pictureGap}px 0 0`
      return `<td valign="top" style="padding:${padding};">${image(c, item.url, item.size, item.alt, item.shape, item.part)}</td>`
    })
    return `<table ${TABLE}${position === 'right' ? ' align="right"' : ''}>${vertical ? cells.map(one => `<tr>${one}</tr>`).join('') : `<tr>${cells.join('')}</tr>`}</table>`
  }
  const left = pictures('left'), right = pictures('right'), top = pictures('top'), bottom = pictures('bottom')
  const columns = `<table ${TABLE} width="${width}" style="width:${width}px;table-layout:fixed;"><tr>`
    + (left ? `<td width="${leftWidth}" valign="top" style="width:${leftWidth}px;">${left}</td>` : '')
    + `<td width="${textWidth}" valign="top" style="width:${textWidth}px;word-wrap:break-word;overflow-wrap:break-word;"><table ${TABLE} width="${textWidth}" style="width:${textWidth}px;table-layout:fixed;">${stack(c)}</table></td>`
    + (right ? `<td width="${rightWidth}" valign="top" style="width:${rightWidth}px;">${right}</td>` : '')
    + '</tr></table>'
  return sized(width, (top ? row(` style="padding-bottom:${s.pictureGap}px;"`, top) : '') + row('', columns) + (bottom ? row(` style="padding-top:${s.pictureGap}px;"`, bottom) : ''))
}

function tplClassicBar(c: Ctx): string {
  const { s, width } = c
  return sized(width, `<tr><td width="4" bgcolor="${s.accent}" style="width:4px;background-color:${s.accent};font-size:0;line-height:0;">&nbsp;</td><td width="16" style="width:16px;font-size:0;line-height:0;">&nbsp;</td><td valign="top"><table ${TABLE}>${stack(c)}</table></td></tr>`)
}

/** Logo when there is one, otherwise the photo. */
function leadPicture(c: Ctx): string {
  const { d, s } = c
  return d.logoUrl ? image(c, d.logoUrl, s.logoSize, d.company || d.name, s.logoShape, 'logo')
    : d.photoUrl ? image(c, d.photoUrl, s.photoSize, d.name, s.photoShape, 'photo') : ''
}

function tplCleanRows(c: Ctx): string {
  const { d, s, width } = c
  const picture = leadPicture(c)
  const size = (d.logoUrl ? s.logoSize : s.photoSize) + s.pictureGap
  const text = `<table ${TABLE}>${stack(c)}</table>`
  return sized(width, picture ? `<tr><td width="${size}" valign="top" style="width:${size}px;">${picture}</td><td valign="top">${text}</td></tr>` : row('', text))
}

function tplBandHeader(c: Ctx): string {
  const { s, width } = c
  const t = tone(c)
  const body = stack(c, { head: false })
  return sized(width,
    row(` bgcolor="${s.accent}" style="background-color:${s.accent};padding:14px 16px;"`, `<table ${TABLE}>${headRows(c, toneOn(s.accent), 'left')}</table>`)
    + (body ? row(` style="padding:12px 16px;border-left:1px solid ${t.line};border-right:1px solid ${t.line};border-bottom:1px solid ${t.line};"`, `<table ${TABLE}>${body}</table>`) : ''))
}

function tplCompactLine(c: Ctx): string {
  const { d, s, width } = c
  const t = tone(c)
  const sign = SEPARATORS[s.separator].mark
  const between = `<span style="color:${t.muted};">&nbsp;&nbsp;${sign ? `${sign}&nbsp;&nbsp;` : ''}</span>`
  const link = (href: string, text: string, color: string) => {
    const inner = href ? `<a href="${esc(href)}" style="color:${color};text-decoration:none;">${esc(text)}</a>` : esc(text)
    return `<span${mark(c, 'contact')}>${inner}</span>`
  }
  const title = [d.title.trim(), d.company.trim()].filter(Boolean).join(', ')
  // The one line keeps phone, email and website, but only the ones left on in Show and order, in your order.
  const contact: Partial<Record<FieldKey, () => string>> = {
    phone: () => link(normalizeUrl(`tel:${d.phone.replace(/[^\d+]/g, '')}`), d.phone.trim(), t.text),
    email: () => link(normalizeUrl(d.email), d.email.trim(), t.text),
    website: () => link(normalizeUrl(d.website), displayUrl(d.website), t.link),
  }
  const parts = [
    d.name.trim() ? `<span${mark(c, 'name')} style="color:${t.name};${s.nameBold ? 'font-weight:bold;' : ''}">${esc(d.name)}</span>` : '',
    title ? `<span${mark(c, 'title')} style="color:${t.muted};">${esc(title)}</span>` : '',
    ...parseFieldOrder(s.fieldOrder).map(key => (d[key].trim() ? contact[key]?.() ?? '' : '')),
  ].filter(Boolean)
  const extras = [socialsTable(c, 'left'), buttonTable(c, 'left'), badgeTable(c, 'left')].filter(Boolean)
    .map(table => `<td valign="middle">${table}</td>`).join('<td width="12" style="width:12px;font-size:0;line-height:0;">&nbsp;</td>')
  return sized(width, row(cell(c, '', 'left', font(c, s.baseSize, t.text)), parts.join(between)) + (extras ? row(' style="padding-top:8px;"', `<table ${TABLE}><tr>${extras}</tr></table>`) : ''))
}

function tplCardCentered(c: Ctx): string {
  const { s, width } = c
  const picture = leadPicture(c)
  return sized(width, (picture ? row(' align="center" style="padding-bottom:12px;"', framed(picture, 'center')) : '')
    + stack(c, { align: 'center', divider: row(' align="center" style="padding:12px 0;"', rule(Math.round(width * 0.6), 1, s.dividerColor, 'center')) }))
}

function tplMinimalMono(c: Ctx): string {
  const { d, s, width } = c
  const t = tone(c)
  const upper = (size: number, color: string, spacing: number) => font(c, size, color, `text-transform:uppercase;letter-spacing:${spacing}px;`)
  const written = handwritten(c)
  const title = role(c)
  const links = SOCIALS.flatMap(network => {
    const parsed = parseSocialValue(network, d.socials[network.key] ?? '')
    return parsed ? [`<a href="${esc(parsed.profileUrl)}" target="_blank" rel="noopener noreferrer" style="color:${t.link};text-decoration:none;">${esc(network.label)}</a>`] : []
  })
  return sized(width, (written ? row(' style="padding-bottom:4px;"', written) : '')
    + row(cell(c, 'name', 'left', upper(s.nameSize, t.name, 3)), esc(d.name))
    + (title ? row(cell(c, 'title', 'left', upper(s.titleSize, t.muted, 1)), esc(title)) : '')
    + (d.tagline.trim() ? row(cell(c, 'title', 'left', font(c, s.baseSize, t.muted)), esc(d.tagline.trim())) : '')
    + row(' style="padding:10px 0;"', rule(36, 2, s.accent, 'left'))
    + contactRows(c, t, 'left')
    + (links.length ? row(`${mark(c, 'icons')} style="padding-top:10px;${upper(10, t.muted, 2)}"`, links.join('&nbsp;&nbsp;·&nbsp;&nbsp;')) : '')
    + block(buttonTable(c, 'left'), 12) + block(badgeTable(c, 'left'), 10))
}

/** The dark surface comes from the box around the layout, see renderSignature. */
const DARK = '#0b1220'
const darkSurface = (s: StyleOpts) => s.bgColor || DARK

function tplDarkCard(c: Ctx): string {
  const { d, s, width } = c
  // Text is picked for the color the box really shows, so a see-through Dark Card stays readable.
  const surface = mixWhite(darkSurface(s), s.bgSeeThrough)
  const t = toneOn(surface)
  const buttonText = surface === '#ffffff' ? '#fefefe' : surface === '#000000' ? '#111111' : surface
  const logo = d.logoUrl ? image(c, d.logoUrl, s.logoSize, d.company || d.name, s.logoShape, 'logo') : ''
  return sized(width, (logo ? row(' style="padding-bottom:10px;"', logo) : '')
    + stack(c, { tone: t, button: { bg: t.text, fg: buttonText }, badgeColor: t.text, divider: gap(6) + `<tr><td height="6" style="border-top:1px solid ${t.line};font-size:6px;line-height:6px;">&nbsp;</td></tr>` }))
}

function tplGradientEdge(c: Ctx): string {
  const { s, width } = c
  return sized(width, `<tr><td height="4" bgcolor="${s.accent}" style="height:4px;background-color:${s.accent};font-size:4px;line-height:4px;">&nbsp;</td></tr>` + row(' style="padding-top:14px;"', `<table ${TABLE}>${stack(c)}</table>`))
}

function tplTwoColumn(c: Ctx): string {
  const { d, s, width } = c
  const t = tone(c)
  const photo = d.photoUrl ? image(c, d.photoUrl, s.photoSize, d.name, s.photoShape, 'photo') : ''
  const side = (photo ? row(' align="right"', framed(photo, 'right')) : '')
    + block(socialsTable(c, 'right'), photo ? 10 : 0, 'right')
    + block(badgeTable(c, 'right'), 10, 'right')
    + block(buttonTable(c, 'right'), 12, 'right')
  return sized(width, `<tr><td valign="top"${side ? ' style="padding-right:20px;"' : ''}><table ${TABLE}>${stack(c, { extras: false })}</table></td>`
    + (side ? `<td valign="top" align="right" style="border-left:1px solid ${t.line};padding-left:20px;"><table ${TABLE} align="right">${side}</table></td>` : '')
    + '</tr>')
}

function tplStackCenter(c: Ctx): string {
  const { s, width } = c
  return sized(width, stack(c, { align: 'center', divider: row(' align="center" style="padding:12px 0;"', rule(48, 2, s.accent, 'center')) }))
}

const TEMPLATES: Record<StyleOpts['template'], (c: Ctx) => string> = {
  classicBar: tplClassicBar,
  cleanRows: tplCleanRows,
  bandHeader: tplBandHeader,
  compactLine: tplCompactLine,
  cardCentered: tplCardCentered,
  minimalMono: tplMinimalMono,
  darkCard: tplDarkCard,
  gradientEdge: tplGradientEdge,
  twoColumn: tplTwoColumn,
  stackCenter: tplStackCenter,
  cesCard: tplCesCard,
}

/** The change a layout pick makes. Card and Dark Card come with their rounded corners when the box corners are straight. */
export function pickLayout(style: StyleOpts, template: TemplateId): Partial<StyleOpts> {
  const corners = LAYOUT_CORNERS[template]
  return corners && style.borderRadius === 0 ? { template, borderRadius: corners } : { template }
}

/** Full signature: sign-off, the layout in its box, banner, disclaimer, optional SigFree line. */
export function renderSignature(data: SignatureData, style: StyleOpts, icons: IconUrls = {}, options: RenderOptions = {}): string {
  const d = normalizeData(data)
  const s = normalizeStyle(style)
  d.photoUrl = normalizeImageUrl(d.photoUrl)
  d.logoUrl = normalizeImageUrl(d.logoUrl)
  d.handwrittenUrl = normalizeImageUrl(d.handwrittenUrl)
  d.banner.imageUrl = normalizeImageUrl(d.banner.imageUrl)

  // Two layouts are a box by nature: Card always has its border, Dark Card always has its surface.
  const card = s.template === 'cardCentered'
  const dark = s.template === 'darkCard'
  const fill = boxFill(dark ? darkSurface(s) : s.bgColor, s.bgSeeThrough)
  const border = s.showBorder || card ? s.borderWidth : 0
  const padding = card || dark ? Math.max(s.padding, 16) : s.padding
  const radius = s.borderRadius
  const sides = s.template === 'cesCard' ? cardSides(d, s) : { left: 0, right: 0 }
  const inner = Math.max(s.signatureWidth - 2 * (padding + border), sides.left + sides.right + 140)
  const width = inner + 2 * (padding + border)

  const c: Ctx = { d, s, icons, o: options, family: FONT_STACKS[s.font][options.safeFonts ? 'safe' : 'stack'], width: inner }
  const t = tone(c)
  const boxStyle = `padding:${padding}px;${border ? `border:${border}px solid ${s.borderColor};` : ''}${radius ? `border-radius:${radius}px;` : ''}${fill ? fill.css : ''}`
  const bannerLink = normalizeUrl(d.banner.linkUrl)
  const banner = d.banner.imageUrl ? image(c, d.banner.imageUrl, width, bannerLink ? displayUrl(bannerLink) : '', s.bannerRadius, 'banner') : ''

  return `<table ${TABLE} width="${width}" style="width:${width}px;">`
    + (d.signoff.trim() ? row(`${mark(c, 'signoff')} style="padding-bottom:8px;${font(c, s.baseSize, t.text)}"`, esc(d.signoff.trim())) : '')
    + row(`${mark(c, 'box')}${fill ? ` bgcolor="${fill.solid}"` : ''} style="${boxStyle}"`, TEMPLATES[s.template](c))
    + (banner ? row(' style="padding-top:14px;"', bannerLink ? `<a href="${esc(bannerLink)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">${banner}</a>` : banner) : '')
    + (d.disclaimer.trim() ? gap(10) + row(`${mark(c, 'disclaimer')} style="padding-top:8px;border-top:1px solid ${t.line};margin:0;font-family:${c.family};font-size:11px;line-height:16px;color:${t.muted};"`, esc(d.disclaimer.trim())) : '')
    + (d.watermark ? row(` style="padding-top:8px;margin:0;font-family:${c.family};font-size:10px;line-height:14px;color:${t.muted};"`, 'Made with SigFree') : '')
    + '</table>'
}
