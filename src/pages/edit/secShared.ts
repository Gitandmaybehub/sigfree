import { useCallback, useMemo, useRef, useState } from 'react'
import type { RangeKey, SignatureData, StyleOpts } from '../../types'
import { RANGES } from '../../types'
import { dataDefaults, styleDefaults, useSigfree } from '../../state/store'
import { ApiError, errorText } from '../../lib/api'
import type { SectionId } from './editUi'

/* Helpers the editor sections share. Hooks live here so the component files only export components. */

/** Every picture kind email apps can get after SigFree prepares it. HEIC turns into JPG on the Mac. */
export const PICTURE_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,image/heic,image/heif,.heic,.heif'

export type StyleKey = Exclude<keyof StyleOpts, 'hoverIcons'>
export type DataKey = keyof SignatureData
type KeysOf<T, V> = { [K in keyof T]: T[K] extends V ? K : never }[keyof T]
export type TextKey = KeysOf<SignatureData, string>
export type FlagKey = Exclude<KeysOf<StyleOpts, boolean>, 'hoverIcons'>
type GroupKey = 'cta' | 'banner' | 'badge'

/** What each section's Reset puts back. Together they cover every setting except hoverIcons. */
export const SECTION_KEYS: Record<SectionId, { style: StyleKey[]; data: DataKey[] }> = {
  layout: { style: ['template'], data: [] },
  colors: { style: ['font', 'accent', 'textColor', 'mutedColor', 'nameColor', 'linkColor', 'baseSize', 'lineSpacing'], data: [] },
  name: { style: ['nameSize', 'nameBold'], data: ['signoff', 'name', 'pronouns'] },
  title: { style: ['titleSize', 'separator'], data: ['title', 'company', 'tagline'] },
  contact: { style: ['labelStyle', 'fieldOrder', 'divider', 'dividerColor'], data: ['phone', 'mobile', 'email', 'website', 'address'] },
  photo: { style: ['photoShape', 'photoSize', 'photoPosition', 'pictureGap'], data: ['photoUrl'] },
  logo: { style: ['logoShape', 'logoSize', 'logoPosition'], data: ['logoUrl'] },
  socials: { style: ['iconSize', 'iconGap', 'iconShape', 'iconColor'], data: ['socials'] },
  button: { style: ['buttonColor', 'buttonTextColor', 'buttonRadius', 'buttonPadX', 'buttonPadY', 'buttonSize'], data: ['cta'] },
  badge: { style: [], data: ['badge'] },
  banner: { style: ['bannerRadius'], data: ['banner'] },
  handwritten: { style: [], data: ['handwrittenUrl'] },
  smallprint: { style: [], data: ['disclaimer', 'watermark'] },
  box: { style: ['bgColor', 'bgSeeThrough', 'borderRadius', 'showBorder', 'borderColor', 'borderWidth', 'signatureWidth', 'padding'], data: [] },
}

// Colors are saved in lower case, so a typed #0A7F79 still counts as the default #0a7f79.
const sameStyle = (a: unknown, b: unknown) => typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : a === b

// An empty social link is the same as no link.
const filledLinks = (links: Record<string, string>) => JSON.stringify(Object.entries(links).filter(([, value]) => value.trim()).sort(([a], [b]) => a.localeCompare(b)))

function sameData(key: DataKey, a: SignatureData[DataKey], b: SignatureData[DataKey]): boolean {
  if (key === 'socials') return filledLinks(a as Record<string, string>) === filledLinks(b as Record<string, string>)
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const left = a as unknown as Record<string, unknown>, right = b as unknown as Record<string, unknown>
    return [...new Set([...Object.keys(left), ...Object.keys(right)])].every(field => left[field] === right[field])
  }
  return a === b
}

const copy = <T,>(value: T): T => (value && typeof value === 'object' ? structuredClone(value) : value)

/** Colors that match the accent move with it, so one accent drives the name, links and button until you set them apart. */
const FOLLOWERS = ['nameColor', 'linkColor', 'buttonColor'] as const
function withAccent(style: StyleOpts, accent: string, skip: readonly string[] = []): Partial<StyleOpts> {
  const patch: Partial<StyleOpts> = { accent }
  for (const key of FOLLOWERS) if (!skip.includes(key) && sameStyle(style[key], style.accent)) patch[key] = accent
  return patch
}

/** One setting wired to a shared control: its value, the change, and the reset arrow. */
export interface Bound<T> { value: T; onChange: (value: T) => void; changed: boolean; onReset: () => void }
export interface BoundFlag { checked: boolean; onChange: (value: boolean) => void; changed: boolean; onReset: () => void }

/** Everything a section needs to read and change the open signature, with its defaults for the reset arrows. */
export function useSecKit() {
  const { profile, updateData, updateStyle, updateProfile } = useSigfree()
  const id = profile.id
  const styleBase = useMemo(() => styleDefaults({ id }), [id])
  const dataBase = useMemo(() => dataDefaults({ id }), [id])
  const { data, style } = profile

  return useMemo(() => {
    const sd = styleBase, dd = dataBase
    const patchStyle = (patch: Partial<StyleOpts>) => updateStyle(patch)
    const patchData = (patch: Partial<SignatureData>) => updateData(patch)
    // Groups (button, banner, badge) and social links change from the latest saved copy,
    // so an upload that finishes later never puts back an older value.
    const patchGroup = <K extends GroupKey>(key: K, patch: Partial<SignatureData[K]>) =>
      updateProfile(id, item => ({ ...item, data: { ...item.data, [key]: { ...item.data[key], ...patch } } }))
    const setSocial = (network: string, change: (raw: string) => string) =>
      updateProfile(id, item => ({ ...item, data: { ...item.data, socials: { ...item.data.socials, [network]: change(item.data.socials[network] ?? '') } } }))

    const st = <K extends StyleKey>(key: K): Bound<StyleOpts[K]> => ({
      value: style[key],
      changed: !sameStyle(style[key], sd[key]),
      onChange: value => patchStyle({ [key]: value } as Partial<StyleOpts>),
      onReset: () => patchStyle({ [key]: sd[key] } as Partial<StyleOpts>),
    })
    const flag = (key: FlagKey): BoundFlag => ({
      checked: style[key],
      changed: style[key] !== sd[key],
      onChange: value => patchStyle({ [key]: value } as Partial<StyleOpts>),
      onReset: () => patchStyle({ [key]: sd[key] } as Partial<StyleOpts>),
    })
    const text = (key: TextKey): Bound<string> => ({
      value: data[key],
      changed: data[key] !== dd[key],
      onChange: value => patchData({ [key]: value } as Partial<SignatureData>),
      onReset: () => patchData({ [key]: dd[key] } as Partial<SignatureData>),
    })
    const groupText = <K extends GroupKey>(key: K, field: keyof SignatureData[K] & string): Bound<string> => ({
      value: String(data[key][field] ?? ''),
      changed: data[key][field] !== dd[key][field],
      onChange: value => patchGroup(key, { [field]: value } as unknown as Partial<SignatureData[K]>),
      onReset: () => patchGroup(key, { [field]: dd[key][field] } as unknown as Partial<SignatureData[K]>),
    })
    const range = (key: RangeKey) => ({ min: RANGES[key][0], max: RANGES[key][1] })
    // Worked out from the latest saved style, so quick changes from the color picker never miss a step.
    const setAccent = (accent: string) => updateProfile(id, item => ({ ...item, style: { ...item.style, ...withAccent(item.style, accent) } }))
    const accent: Bound<string> = { ...st('accent'), onChange: setAccent, onReset: () => setAccent(sd.accent) }

    const changed = (section: SectionId) => {
      const keys = SECTION_KEYS[section]
      return keys.style.some(key => !sameStyle(style[key], sd[key])) || keys.data.some(key => !sameData(key, data[key], dd[key]))
    }
    const reset = (section: SectionId) => {
      const keys = SECTION_KEYS[section]
      // Colors that followed the accent out of this section (the button color) follow it back.
      const follow = keys.style.includes('accent') ? withAccent(style, sd.accent, keys.style) : {}
      if (keys.style.length) patchStyle({ ...follow, ...Object.fromEntries(keys.style.map(key => [key, sd[key]])) } as Partial<StyleOpts>)
      if (keys.data.length) patchData(Object.fromEntries(keys.data.map(key => [key, copy(dd[key])])) as Partial<SignatureData>)
    }

    return { data, style, sd, dd, patchStyle, patchData, patchGroup, setSocial, st, flag, text, groupText, range, accent, changed, reset }
  }, [id, data, style, styleBase, dataBase, updateData, updateStyle, updateProfile])
}

export type SecKit = ReturnType<typeof useSecKit>

/**
 * Runs one upload (or fix) and remembers it. When picture storage is not set up yet,
 * `needsSetup` turns on; `setUp()` sets storage up and then runs the same job again by itself.
 */
export function useStorageTask() {
  const { setupStorage } = useSigfree()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [needsSetup, setNeedsSetup] = useState(false)
  const [settingUp, setSettingUp] = useState(false)
  const retry = useRef<(() => Promise<void>) | null>(null)
  const running = useRef(false)

  const run = useCallback(async (job: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    retry.current = job
    setBusy(true); setError(''); setNeedsSetup(false)
    try {
      await job()
      retry.current = null
    } catch (problem) {
      setNeedsSetup(problem instanceof ApiError && problem.code === 'storage')
      setError(errorText(problem))
    } finally {
      running.current = false
      setBusy(false)
    }
  }, [])

  const setUp = useCallback(async () => {
    setSettingUp(true); setError('')
    try { await setupStorage() } catch (problem) {
      setSettingUp(false)
      setError(errorText(problem))
      return
    }
    setSettingUp(false); setNeedsSetup(false)
    const job = retry.current
    if (job) await run(job)
  }, [setupStorage, run])

  const clear = useCallback(() => { setError(''); setNeedsSetup(false); retry.current = null }, [])

  return { busy, error, needsSetup, settingUp, run, setUp, clear }
}

/** A link email apps can load: https only, with a real domain. Empty when it is not one. */
export function httpsLink(raw: string): string {
  const value = raw.trim()
  if (!/^https:\/\//i.test(value) || /\s/.test(value)) return ''
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname.includes('.') && !url.username && !url.password ? url.href : ''
  } catch { return '' }
}

/** A social value is a link, or `icon:<own icon picture>|<link>` when you use your own icon. */
export function splitSocial(raw: string): { icon: string; link: string } {
  const match = /^\s*icon:([^|]*)\|?(.*)$/is.exec(raw ?? '')
  return match ? { icon: match[1].trim(), link: match[2] } : { icon: '', link: raw ?? '' }
}

export function joinSocial(icon: string, link: string): string {
  return icon ? `icon:${icon}|${link}` : link
}

/** The first picture file in a drop or a paste. */
export function pictureFrom(transfer: DataTransfer | null): File | null {
  if (!transfer) return null
  const file = transfer.files?.[0]
  if (file) return file
  for (const item of Array.from(transfer.items ?? [])) {
    if (item.kind === 'file') { const found = item.getAsFile(); if (found) return found }
  }
  return null
}
