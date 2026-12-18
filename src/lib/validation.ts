import type { SignatureData, StyleOpts, FieldKey } from '../types'
import { FIELD_KEYS, FONT_STACKS, ICON_RADII, IMAGE_RADII, LAYOUT_CORNERS, RANGES, SEPARATORS, TEMPLATE_META } from '../types'
import { DEFAULT_DATA, DEFAULT_STYLE } from './presets'

function object(raw: unknown, label: string): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${label} must be an object.`)
  return raw as Record<string, unknown>
}

function mergeFields<T extends object>(defaults: T, raw: unknown, label: string): T {
  const input = object(raw, label)
  const result = { ...defaults }
  for (const key of Object.keys(defaults) as (keyof T)[]) {
    if (!Object.hasOwn(input, key)) continue
    if (typeof input[key as string] !== typeof defaults[key]) throw new Error(`${label}.${String(key)} has the wrong type.`)
    result[key] = input[key as string] as T[keyof T]
  }
  return result
}

/** Restore known fields only. Invalid supplied values fail before changing the saved signature. */
export function normalizeData(raw: unknown): SignatureData {
  const input = object(raw, 'Signature')
  const result = mergeFields(DEFAULT_DATA, raw, 'Signature')
  result.banner = mergeFields(DEFAULT_DATA.banner, input.banner ?? {}, 'Banner')
  result.cta = mergeFields(DEFAULT_DATA.cta, input.cta ?? {}, 'Button')
  result.badge = mergeFields(DEFAULT_DATA.badge, input.badge ?? {}, 'Badge')
  result.socials = { ...DEFAULT_DATA.socials }
  if (Object.hasOwn(input, 'socials')) {
    result.socials = {}
    for (const [key, value] of Object.entries(object(input.socials, 'Social links'))) {
      if (typeof value !== 'string') throw new Error('Social links must contain text.')
      if (key !== '__proto__') result.socials[key] = value
    }
  }
  for (const key of ['banner', 'cta', 'badge'] as const) {
    if (Object.hasOwn(input, key) && input[key] === null) throw new Error(`${key} must be an object.`)
  }
  return result
}

const HEX = /^#[\da-f]{6}$/i
const SHORT_HEX = /^#[\da-f]{3}$/i
const COLOR_KEYS = ['accent', 'textColor', 'mutedColor', 'nameColor', 'linkColor', 'borderColor', 'dividerColor', 'buttonColor', 'buttonTextColor'] as const

/** Contact lines you chose to show, in your order. Unknown names and repeats are dropped. */
export function parseFieldOrder(value: string): FieldKey[] {
  const seen = new Set<FieldKey>()
  for (const part of value.split(',')) {
    const key = part.trim() as FieldKey
    if (FIELD_KEYS.includes(key)) seen.add(key)
  }
  return [...seen]
}

/**
 * Styles saved before version 2 have fewer settings. The missing ones are filled from
 * what that signature already looked like, so an old signature keeps its look.
 */
export function normalizeStyle(raw: unknown): StyleOpts {
  const input = object(raw, 'Style')
  const result = mergeFields(DEFAULT_STYLE, raw, 'Style')
  const has = (key: keyof StyleOpts) => Object.hasOwn(input, key)
  if (!has('nameColor')) result.nameColor = result.textColor
  if (!has('linkColor')) result.linkColor = result.accent
  if (!has('buttonColor')) result.buttonColor = result.accent
  if (!has('nameSize')) result.nameSize = result.baseSize + 3
  if (!has('titleSize')) result.titleSize = result.baseSize + 1
  if (!has('iconGap')) result.iconGap = Math.round(result.iconSize / 3)

  if (!Object.hasOwn(TEMPLATE_META, result.template)) throw new Error('Choose a valid template.')
  // Before the box had its own corner setting, Card and Dark Card were always drawn rounded. Old saves keep that look.
  if (!has('bgSeeThrough') && Number.isFinite(result.borderRadius)) result.borderRadius = Math.max(result.borderRadius, LAYOUT_CORNERS[result.template] ?? 0)
  if (!Object.hasOwn(FONT_STACKS, result.font)) throw new Error('Choose a valid font.')
  if (!Object.hasOwn(SEPARATORS, result.separator)) throw new Error('Choose a valid separator.')
  if (!['none', 'letter', 'word'].includes(result.labelStyle)) throw new Error('Choose a valid label style.')
  for (const position of [result.photoPosition, result.logoPosition]) {
    if (!['left', 'right', 'top', 'bottom'].includes(position)) throw new Error('Choose a valid picture position.')
  }
  for (const shape of [result.photoShape, result.logoShape]) {
    if (!Object.hasOwn(IMAGE_RADII, shape)) throw new Error('Choose a valid picture shape.')
  }
  if (!Object.hasOwn(ICON_RADII, result.iconShape)) throw new Error('Choose a valid icon shape.')
  for (const [key, [min, max]] of Object.entries(RANGES) as [keyof typeof RANGES, readonly [number, number]][]) {
    const value = result[key]
    if (!Number.isFinite(value) || value < min || value > max) throw new Error(`${key} must be ${min} to ${max}.`)
    result[key] = Math.round(value)
  }
  for (const key of COLOR_KEYS) {
    // Old saves could hold a three digit color. Widen it so every color is six digits.
    if (SHORT_HEX.test(result[key])) result[key] = '#' + [...result[key].slice(1)].map(c => c + c).join('')
    if (!HEX.test(result[key])) throw new Error('Colors must use a hex value.')
  }
  if (result.bgColor !== '' && !HEX.test(result.bgColor)) throw new Error('Background must be empty or a hex value.')
  if (result.iconColor !== 'brand' && !HEX.test(result.iconColor)) throw new Error('Icon color must be brand or a hex value.')
  result.fieldOrder = parseFieldOrder(result.fieldOrder).join(',')
  return result
}

/** Only web links become remote images; local raster images are allowed in the preview. */
export function normalizeImageUrl(raw: string): string {
  const value = raw.trim()
  if (/^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z\d+/]+={0,2}$/i.test(value)) return value
  return normalizeUrl(value, true)
}

export function normalizeUrl(raw: string, webOnly = false): string {
  const value = raw.trim()
  // eslint-disable-next-line no-control-regex -- Reject characters that browsers silently strip from URL schemes.
  if (!value || /[\u0000- \u007f]/.test(value)) return ''
  if (!webOnly) {
    if (/^mailto:[^<>]+@[^<>]+$/i.test(value) || /^tel:\+?[\d().-]+$/i.test(value)) return value
    if (/^[\w.+-]+@[\w.-]+\.\w+$/.test(value)) return `mailto:${value}`
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(value) && !/^https?:\/\//i.test(value)) return ''
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value.replace(/^\/+/, '')}`)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : ''
  } catch {
    return ''
  }
}
