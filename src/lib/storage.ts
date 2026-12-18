import type { ImageSizes, SignatureData, StyleOpts } from '../types'
import type { IconUrls } from './icons'
import type { AppSettings } from './appSettings'
import { normalizeAppSettings } from './appSettings'
import { BLANK_DATA, DEFAULT_DATA, DEFAULT_STYLE, NAMED_PRESETS } from './presets'
import { normalizeData, normalizeStyle } from './validation'
import { sanitizeSignatureHtml } from './freeform'

// The first six keys never change, so signatures saved by every earlier version still load.
const KEY = {
  data: 'sigfree.data.v3',
  style: 'sigfree.style.v3',
  profiles: 'sigfree.profiles.v1',
  freeform: 'sigfree.freeform.v1',
  active: 'sigfree.active-profile',
  icons: 'sigfree.icons.v1',
  // Added in version 2.
  removed: 'sigfree.removed.v1',
  settings: 'sigfree.app-settings.v1',
  sizes: 'sigfree.sizes.v1',
  savedAt: 'sigfree.saved-at.v1',
} as const

export interface Freeform { html: string; enabled: boolean }

export interface Profile {
  /** The starting profiles use their preset keys ('work', 'personal' and 'school'). Profiles you add get 'p-...'. */
  id: string
  label: string
  data: SignatureData
  style: StyleOpts
  freeform: Freeform
}

export interface Workspace {
  profiles: Profile[]
  active: string
  /** Starting profiles you deleted, so they do not come back. */
  removed: string[]
}

/** Everything SigFree keeps, as one object. Saved on the Mac too, and used for backup files. */
export interface SavedState {
  version: 2
  workspace: Workspace
  settings: AppSettings
  sizes: ImageSizes
  icons: IconUrls
}

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export function normalizeFreeform(value: unknown): Freeform {
  if (value == null) return { html: '', enabled: false }
  if (!isObject(value) || typeof value.html !== 'string' || value.html.length > 1000000 || typeof value.enabled !== 'boolean') throw new Error('Invalid freeform layout.')
  return { html: sanitizeSignatureHtml(value.html), enabled: value.enabled }
}

const presetLabel = (id: string) => NAMED_PRESETS.find(preset => preset.key === id)?.label ?? ''

export function newProfileId(): string {
  return `p-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/** The starting details for a profile that was never saved. */
export function presetProfile(id: string): Profile | null {
  const preset = NAMED_PRESETS.find(item => item.key === id)
  if (!preset) return null
  return { id, label: preset.label, data: preset.build(), style: { ...DEFAULT_STYLE, ...preset.style }, freeform: { html: '', enabled: false } }
}

export function blankProfile(label: string): Profile {
  return { id: newProfileId(), label, data: { ...BLANK_DATA, socials: {} }, style: { ...DEFAULT_STYLE }, freeform: { html: '', enabled: false } }
}

/** One saved profile, checked. Returns null when it cannot be read. */
function readProfile(id: string, raw: unknown): Profile | null {
  if (!isObject(raw)) return null
  try {
    const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, 60) : presetLabel(id) || 'Signature'
    return { id, label, data: normalizeData(raw.data ?? DEFAULT_DATA), style: normalizeStyle(raw.style ?? DEFAULT_STYLE), freeform: normalizeFreeform(raw.freeform) }
  } catch { return null }
}

/** Checks a workspace from the Mac or a backup file. Throws with a plain reason when it cannot be used. */
export function normalizeWorkspace(raw: unknown): Workspace {
  if (!isObject(raw) || !Array.isArray(raw.profiles)) throw new Error('This is not a SigFree backup.')
  const profiles: Profile[] = []
  const seen = new Set<string>()
  for (const item of raw.profiles) {
    if (!isObject(item) || typeof item.id !== 'string' || !/^[\w-]{1,60}$/.test(item.id) || seen.has(item.id)) throw new Error('A signature in this backup could not be read. Your signatures were not replaced.')
    const profile = readProfile(item.id, item)
    if (!profile) throw new Error('A signature in this backup could not be read. Your signatures were not replaced.')
    profiles.push(profile); seen.add(profile.id)
  }
  if (!profiles.length) throw new Error('This backup has no signatures in it.')
  const removed = Array.isArray(raw.removed) ? raw.removed.filter((id): id is string => typeof id === 'string' && !seen.has(id)) : []
  const active = typeof raw.active === 'string' && seen.has(raw.active) ? raw.active : profiles[0].id
  return { profiles, active, removed }
}

function readJson(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) || 'null') } catch { return null }
}

/** What this browser has saved. `found` is false on a browser that never saved anything. */
export function loadWorkspace(): { workspace: Workspace; found: boolean } {
  const map = readJson(KEY.profiles)
  const saved = isObject(map) ? map : {}
  const removedRaw = readJson(KEY.removed)
  const removed = Array.isArray(removedRaw) ? removedRaw.filter((id): id is string => typeof id === 'string') : []
  let activeId = ''
  try { activeId = localStorage.getItem(KEY.active) || '' } catch { /* Private windows can block storage. */ }
  const looseData = readJson(KEY.data)
  const found = Object.keys(saved).length > 0 || looseData !== null

  const order = [...NAMED_PRESETS.map(preset => preset.key).filter(id => !removed.includes(id)), ...Object.keys(saved)]
  const profiles: Profile[] = []
  for (const id of new Set(order)) {
    if (id === '__proto__' || !/^[\w-]{1,60}$/.test(id)) continue
    let profile = readProfile(id, saved[id])
    // Version 1 kept the open signature in its own keys. Use them when the list has no copy.
    if (!profile && id === (activeId || NAMED_PRESETS[0].key) && looseData !== null) {
      profile = readProfile(id, { data: looseData, style: readJson(KEY.style), freeform: readJson(KEY.freeform) })
    }
    profile ??= presetProfile(id)
    if (profile) profiles.push(profile)
  }
  if (!profiles.length) profiles.push(presetProfile(NAMED_PRESETS[0].key) ?? blankProfile('Signature'))
  const active = profiles.some(profile => profile.id === activeId) ? activeId : profiles[0].id
  return { workspace: { profiles, active, removed: removed.filter(id => !profiles.some(profile => profile.id === id)) }, found }
}

/** Saves every profile. Throws when the browser refuses, for example when storage is full. */
export function saveWorkspace(workspace: Workspace): void {
  const active = workspace.profiles.find(profile => profile.id === workspace.active) ?? workspace.profiles[0]
  const map = Object.fromEntries(workspace.profiles.map(profile => [profile.id, { label: profile.label, data: profile.data, style: profile.style, freeform: profile.freeform }]))
  localStorage.setItem(KEY.profiles, JSON.stringify(map))
  localStorage.setItem(KEY.data, JSON.stringify(active.data))
  localStorage.setItem(KEY.style, JSON.stringify(active.style))
  localStorage.setItem(KEY.freeform, JSON.stringify(active.freeform))
  localStorage.setItem(KEY.active, active.id)
  localStorage.setItem(KEY.removed, JSON.stringify(workspace.removed))
  localStorage.setItem(KEY.savedAt, String(Date.now()))
  localStorage.removeItem('sigfree.gh.token')
}

export function localSavedAt(): number {
  try { return Number(localStorage.getItem(KEY.savedAt)) || 0 } catch { return 0 }
}

export function loadAppSettings(): AppSettings {
  return normalizeAppSettings(readJson(KEY.settings))
}

export function saveAppSettings(settings: AppSettings): void {
  try { localStorage.setItem(KEY.settings, JSON.stringify(settings)) } catch { /* Settings fall back to defaults next time. */ }
}

export function normalizeSizes(raw: unknown): ImageSizes {
  const sizes: ImageSizes = {}
  if (!isObject(raw)) return sizes
  for (const [url, value] of Object.entries(raw)) {
    if (!url.startsWith('https://') || url.length > 4000 || !isObject(value)) continue
    const w = Number(value.w), h = Number(value.h)
    if (Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && w <= 20000 && h <= 20000) sizes[url] = { w, h }
  }
  return sizes
}

export function loadSizes(): ImageSizes {
  return normalizeSizes(readJson(KEY.sizes))
}

export function saveSizes(sizes: ImageSizes): void {
  try { localStorage.setItem(KEY.sizes, JSON.stringify(sizes)) } catch { /* Sizes are read again when needed. */ }
}

// Pictures the first version saved in a GitHub repo that no longer exists. Those icons are drawn again.
const DEAD_HOSTS = ['/sigfree-assets/', '/sigfree-assets@']

export function normalizeIconUrls(raw: unknown): IconUrls {
  const urls: IconUrls = {}
  if (!isObject(raw)) return urls
  for (const [key, url] of Object.entries(raw)) {
    if (typeof url === 'string' && url.startsWith('https://') && !DEAD_HOSTS.some(dead => url.includes(dead))) urls[key] = url
  }
  return urls
}

export function loadIconUrls(): IconUrls {
  return normalizeIconUrls(readJson(KEY.icons))
}

export function saveIconUrls(urls: IconUrls): void {
  try { localStorage.setItem(KEY.icons, JSON.stringify(urls)) } catch { /* Icons are drawn again next time. */ }
}

/** Reads a backup file or the copy on the Mac. Version 1 files hold one signature; version 2 holds everything. */
export function parseSavedState(raw: unknown): { kind: 'one'; profile: Pick<Profile, 'data' | 'style' | 'freeform'> } | { kind: 'all'; state: Omit<SavedState, 'settings'> & { settings: AppSettings | null } } {
  if (!isObject(raw)) throw new Error('This is not a SigFree backup.')
  if (raw.version === 1 && isObject(raw.data) && isObject(raw.style)) {
    return { kind: 'one', profile: { data: normalizeData(raw.data), style: normalizeStyle(raw.style), freeform: normalizeFreeform(raw.freeform) } }
  }
  if (raw.version === 2 && isObject(raw.workspace)) {
    return { kind: 'all', state: {
      version: 2,
      workspace: normalizeWorkspace(raw.workspace),
      settings: isObject(raw.settings) ? normalizeAppSettings(raw.settings) : null,
      sizes: normalizeSizes(raw.sizes),
      icons: normalizeIconUrls(raw.icons),
    } }
  }
  throw new Error('This is not a SigFree backup.')
}
