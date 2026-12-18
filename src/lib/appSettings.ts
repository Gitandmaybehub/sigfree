/** How the SigFree app itself looks and behaves. Every value here shows on the Settings page. */
export interface AppSettings {
  /* Look */
  accent: string
  accentHover: string
  background: string
  surface: string
  line: string
  text: string
  muted: string
  radius: number
  textSize: number
  /* Preview */
  previewDevice: 'desktop' | 'phone'
  previewDark: boolean
  previewPaper: string
  previewDarkPaper: string
  layoutPictures: boolean
  /* Timing, in milliseconds unless the name says seconds */
  saveDelay: number
  serverSaveDelay: number
  iconDelay: number
  toastTime: number
  statusEvery: number
  /* On or off */
  serverBackup: boolean
  checkPictures: boolean
  autoRepair: boolean
  addonSync: boolean
  motion: 'system' | 'on' | 'off'
  /* Limits */
  gmailLimit: number
  largePictureKb: number
}

export const DARK_LOOK = {
  accent: '#52a2c4', accentHover: '#4892b2', background: '#0a0b0d', surface: '#111316',
  line: '#24282e', text: '#e8eaed', muted: '#9aa1ab',
} satisfies Partial<AppSettings>

export const LIGHT_LOOK = {
  accent: '#3b8db0', accentHover: '#337c9c', background: '#f4f5f7', surface: '#ffffff',
  line: '#dfe3e8', text: '#14171b', muted: '#5b636d',
} satisfies Partial<AppSettings>

export const DEFAULT_APP_SETTINGS: AppSettings = {
  ...DARK_LOOK,
  radius: 12,
  textSize: 14,
  previewDevice: 'desktop',
  previewDark: false,
  previewPaper: '#ffffff',
  previewDarkPaper: '#1c1c1e',
  layoutPictures: true,
  saveDelay: 300,
  serverSaveDelay: 2000,
  iconDelay: 900,
  toastTime: 4000,
  statusEvery: 10,
  serverBackup: true,
  checkPictures: true,
  autoRepair: true,
  addonSync: true,
  motion: 'system',
  gmailLimit: 10000,
  largePictureKb: 200,
}

/** Lowest and highest value for every number above. */
export const APP_RANGES = {
  radius: [0, 24],
  textSize: [12, 18],
  saveDelay: [0, 3000],
  serverSaveDelay: [500, 30000],
  iconDelay: [200, 5000],
  toastTime: [1500, 15000],
  statusEvery: [3, 120],
  gmailLimit: [1000, 20000],
  largePictureKb: [20, 2000],
} as const satisfies Partial<Record<keyof AppSettings, readonly [number, number]>>

const COLOR_KEYS = ['accent', 'accentHover', 'background', 'surface', 'line', 'text', 'muted', 'previewPaper', 'previewDarkPaper'] as const
const HEX = /^#[\da-f]{6}$/i

/** Keeps every valid value and quietly drops the rest, so a bad saved value never loses the others. */
export function normalizeAppSettings(raw: unknown): AppSettings {
  const result: AppSettings = { ...DEFAULT_APP_SETTINGS }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result
  const input = raw as Record<string, unknown>
  for (const key of Object.keys(DEFAULT_APP_SETTINGS) as (keyof AppSettings)[]) {
    const value = input[key]
    if (typeof value !== typeof DEFAULT_APP_SETTINGS[key]) continue
    ;(result as unknown as Record<string, unknown>)[key] = value
  }
  for (const [key, [min, max]] of Object.entries(APP_RANGES) as [keyof typeof APP_RANGES, readonly [number, number]][]) {
    const value = Number(result[key])
    result[key] = Number.isFinite(value) ? Math.round(Math.min(max, Math.max(min, value))) : DEFAULT_APP_SETTINGS[key]
  }
  for (const key of COLOR_KEYS) if (!HEX.test(result[key])) result[key] = DEFAULT_APP_SETTINGS[key]
  if (!['desktop', 'phone'].includes(result.previewDevice)) result.previewDevice = DEFAULT_APP_SETTINGS.previewDevice
  if (!['system', 'on', 'off'].includes(result.motion)) result.motion = DEFAULT_APP_SETTINGS.motion
  return result
}

export function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Puts the look on the page as CSS variables. */
export function applyAppSettings(s: AppSettings, root: HTMLElement = document.documentElement): void {
  const vars: Record<string, string> = {
    '--accent': s.accent, '--accent-hover': s.accentHover, '--bg': s.background, '--surface': s.surface,
    '--line': s.line, '--text': s.text, '--muted': s.muted, '--radius': `${s.radius}px`, '--text-size': `${s.textSize}px`,
    '--on-accent': luminance(s.accent) > 0.18 ? '#071016' : '#ffffff',
    '--paper': s.previewPaper, '--paper-dark': s.previewDarkPaper,
  }
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value)
  const dark = luminance(s.background) < 0.2
  root.style.colorScheme = dark ? 'dark' : 'light'
  root.dataset.theme = dark ? 'dark' : 'light'
  root.dataset.motion = s.motion
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', s.background)
}
