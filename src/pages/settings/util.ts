import { createContext } from 'react'
import type { AppSettings } from '../../lib/appSettings'
import { DARK_LOOK, DEFAULT_APP_SETTINGS, LIGHT_LOOK, luminance } from '../../lib/appSettings'
import type { ServerSettings } from '../../lib/api'

/* Helpers for the Settings page. No components here, so the component files stay clean. */

export type GroupId = 'look' | 'preview' | 'storage' | 'backups' | 'saving' | 'behavior' | 'limits' | 'reset'

/** Every group, top to bottom. The id is the address: #settings/look opens and shows Look. */
export const GROUPS: readonly { id: GroupId; title: string }[] = [
  { id: 'look', title: 'Look' },
  { id: 'preview', title: 'Preview' },
  { id: 'storage', title: 'Picture storage' },
  { id: 'backups', title: 'Backups' },
  { id: 'saving', title: 'Timing' },
  { id: 'behavior', title: 'On or off' },
  { id: 'limits', title: 'Limits' },
  { id: 'reset', title: 'Reset' },
]
export const GROUP_IDS: readonly GroupId[] = GROUPS.map(group => group.id)
export const isGroupId = (value: string): value is GroupId => (GROUP_IDS as readonly string[]).includes(value)

/** Which groups are open, shared by the page and its groups. */
export interface Groups {
  isOpen(id: GroupId): boolean
  setOpen(id: GroupId, open: boolean): void
  /** Clears Find, opens the group and scrolls to it. */
  reveal(id: GroupId): void
}
export const GroupsContext = createContext<Groups>({ isOpen: () => true, setOpen: () => {}, reveal: () => {} })

/** The app settings each group shows, in screen order. */
export const GROUP_KEYS = {
  look: ['accent', 'accentHover', 'background', 'surface', 'line', 'text', 'muted', 'radius', 'textSize'],
  preview: ['previewDevice', 'previewDark', 'previewPaper', 'previewDarkPaper', 'layoutPictures'],
  backups: ['serverBackup'],
  saving: ['saveDelay', 'serverSaveDelay', 'iconDelay', 'toastTime', 'statusEvery'],
  behavior: ['checkPictures', 'autoRepair', 'addonSync', 'motion'],
  limits: ['gmailLimit', 'largePictureKb'],
} as const satisfies Partial<Record<GroupId, readonly (keyof AppSettings)[]>>

type Listed = (typeof GROUP_KEYS)[keyof typeof GROUP_KEYS][number]
type MustBeEmpty<T extends never> = T
/** The type check fails here when AppSettings gets a value that has no place on the Settings page. */
export type EverySettingListed = MustBeEmpty<Exclude<keyof AppSettings, Listed>>

export const LOOK_COLORS = ['accent', 'accentHover', 'background', 'surface', 'line', 'text', 'muted'] as const

type Key = keyof AppSettings

/** Colors match whatever their letter case. */
export const same = (a: unknown, b: unknown): boolean =>
  typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : a === b

export const isChanged = (settings: AppSettings, key: Key): boolean => !same(settings[key], DEFAULT_APP_SETTINGS[key])
export const anyChanged = (settings: AppSettings, keys: readonly Key[]): boolean => keys.some(key => isChanged(settings, key))

export function pick(settings: AppSettings, keys: readonly Key[]): Partial<AppSettings> {
  const out: Partial<AppSettings> = {}
  for (const key of keys) Object.assign(out, { [key]: settings[key] })
  return out
}

export function one<K extends Key>(key: K, value: AppSettings[K]): Partial<AppSettings> {
  const out: Partial<AppSettings> = {}
  out[key] = value
  return out
}

export const isLook = (settings: AppSettings, look: typeof DARK_LOOK | typeof LIGHT_LOOK): boolean =>
  LOOK_COLORS.every(key => same(settings[key], look[key]))

/** How far apart two colors are for reading, from 1 (the same) to 21 (black on white). */
export function contrast(a: string, b: string): number {
  const x = luminance(a), y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** Text needs 4.5 to 1 to be easy to read. */
export const READABLE = 4.5

/** The first color that reads well on every background given. Black or white always reads on one color. */
function readableOn(options: string[], backgrounds: string[]): string | undefined {
  return options.find(color => backgrounds.every(background => contrast(color, background) >= READABLE))
}

const TEXT_CHOICES = [DARK_LOOK.text, LIGHT_LOOK.text, '#ffffff', '#000000']
const SOFT_CHOICES = [DARK_LOOK.muted, LIGHT_LOOK.muted, ...TEXT_CHOICES]

/** Text colors that are hard to read, in plain words, with colors that fix it. Null when all of it reads well. */
export function lookProblem(settings: AppSettings): { text: string; fix: Partial<AppSettings> } | null {
  const { background } = settings
  const fix: Partial<AppSettings> = {}
  let surface = settings.surface
  let text = ''
  if (contrast(settings.text, background) < READABLE) text = 'Text is hard to read on the background.'
  else if (contrast(settings.text, surface) < READABLE) text = 'Text is hard to read on panels.'
  if (text) {
    let choice = readableOn(TEXT_CHOICES, [background, surface])
    if (!choice) {
      // No one text color reads on both, so the panels go back to the shade that suits the background.
      choice = readableOn(TEXT_CHOICES, [background]) ?? '#ffffff'
      const look = contrast('#000000', background) >= contrast('#ffffff', background) ? LIGHT_LOOK : DARK_LOOK
      surface = contrast(choice, look.surface) >= READABLE ? look.surface : background
      fix.surface = surface
    }
    fix.text = choice
  }
  if (contrast(settings.muted, surface) < READABLE) {
    text ||= 'Soft text is hard to read on panels.'
    fix.muted = readableOn(SOFT_CHOICES, [surface]) ?? '#ffffff'
  }
  return text ? { text, fix } : null
}

/** What the server on this Mac starts with (scripts/server.mjs, defaultSettings). */
export const SERVER_DEFAULTS: ServerSettings = { storageRepo: '', imageHost: 'jsdelivr', maxImagePx: 480 }

/** owner/name, the same check the server makes. */
export const REPO = /^[\w.-]+\/[\w.-]+$/

/** Takes a pasted GitHub address too: https://github.com/me/pictures becomes me/pictures. */
export function cleanRepo(raw: string): string {
  return raw.trim().replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '')
}

/** Today as 2026-11-20, in this Mac's time zone. */
export function localDate(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** Nov 20, from a daily copy named state-2026-11-20.json. */
export function dateFromName(name: string): string {
  const match = /(\d{4})-(\d{2})-(\d{2})/.exec(name)
  if (!match) return name
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/** Plain words for a backup file that cannot be read. */
export function backupError(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  return /^(This|A signature in this backup) /.test(message) ? message : 'This file is not a SigFree backup.'
}

const OPEN_KEY = 'sigfree.settings-open.v1'

/** Which groups are open. A group with no saved choice is open. */
export function readOpen(): Partial<Record<GroupId, boolean>> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(OPEN_KEY) || 'null')
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out: Partial<Record<GroupId, boolean>> = {}
    for (const id of GROUP_IDS) {
      const value = (raw as Record<string, unknown>)[id]
      if (typeof value === 'boolean') out[id] = value
    }
    return out
  } catch { return {} }
}

export function writeOpen(value: Partial<Record<GroupId, boolean>>): void {
  try { localStorage.setItem(OPEN_KEY, JSON.stringify(value)) } catch { /* Private windows can block storage; groups then start open. */ }
}
