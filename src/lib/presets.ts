import type { SignatureData, StyleOpts } from '../types'

/** Starting details for a made-up person. Every email and link uses the reserved example domains.
 *  There are no pictures until you add your own photo and logo. */
export const DEFAULT_DATA: SignatureData = {
  signoff: '',
  name: 'Jordan Lee',
  pronouns: '',
  title: 'Founder',
  company: 'Lee Studio',
  tagline: '',
  phone: '',
  mobile: '',
  email: 'jordan@example.com',
  website: 'example.com',
  address: '',
  photoUrl: '',
  logoUrl: '',
  handwrittenUrl: '',
  socials: {},
  banner: { imageUrl: '', linkUrl: '' },
  cta: { text: '', url: '' },
  badge: { enabled: false, text: 'Verified' },
  disclaimer: '',
  watermark: false,
}

/** Colors stay off pure black and pure white: some mail apps flip those two in dark mode. */
export const DEFAULT_STYLE: StyleOpts = {
  template: 'cesCard',
  font: 'arial',
  accent: '#087f79',
  textColor: '#030712',
  mutedColor: '#6b7280',
  nameColor: '#030712',
  linkColor: '#087f79',
  bgColor: '',
  baseSize: 13,
  nameSize: 16,
  titleSize: 14,
  nameBold: true,
  lineSpacing: 150,
  separator: 'dot',
  labelStyle: 'none',
  fieldOrder: 'phone,mobile,email,website,address',
  photoPosition: 'left',
  logoPosition: 'left',
  photoShape: 'rounded',
  logoShape: 'rounded',
  photoSize: 80,
  logoSize: 80,
  pictureGap: 14,
  bgSeeThrough: 0,
  signatureWidth: 520,
  padding: 12,
  showBorder: false,
  borderColor: '#e2e2e2',
  borderWidth: 1,
  borderRadius: 0,
  divider: false,
  dividerColor: '#e5e7eb',
  iconSize: 20,
  iconGap: 7,
  iconShape: 'circle',
  iconColor: 'brand',
  buttonColor: '#087f79',
  buttonTextColor: '#fefefe',
  buttonRadius: 6,
  buttonPadX: 18,
  buttonPadY: 9,
  buttonSize: 13,
  bannerRadius: 8,
  hoverIcons: false,
}

export interface NamedPreset {
  key: string
  label: string
  build(): SignatureData
  style: Partial<StyleOpts>
}

/** One accent drives the link and the button until you change them apart. */
const tint = (accent: string): Partial<StyleOpts> => ({ accent, linkColor: accent, buttonColor: accent })

/** Work signature: photo, logo, social icons and a button. */
export const WORK_PRESET: NamedPreset = {
  key: 'work',
  label: 'Work',
  build: () => ({
    ...DEFAULT_DATA,
    socials: { instagram: 'https://example.com/instagram', facebook: 'https://example.com/facebook' },
    cta: { text: 'Book a call', url: 'https://example.com/book' },
  }),
  style: tint('#087f79'),
}

/** Personal signature: photo and one social link, no logo or company. */
export const PERSONAL_PRESET: NamedPreset = {
  key: 'personal',
  label: 'Personal',
  build: () => ({
    ...DEFAULT_DATA,
    title: '',
    company: '',
    email: 'jordan.lee@example.net',
    website: '',
    socials: { instagram: 'https://example.com/instagram' },
  }),
  style: tint('#030712'),
}

/** Student signature with a badge. */
export const SCHOOL_PRESET: NamedPreset = {
  key: 'school',
  label: 'Student',
  build: () => ({
    ...DEFAULT_DATA,
    title: 'Student',
    company: 'Example University',
    email: 'jordan.lee@example.org',
    website: 'example.org',
    address: 'Anytown, USA',
    socials: { linkedin: 'https://example.com/linkedin' },
    badge: { enabled: true, text: 'Example University Student' },
  }),
  style: tint('#024698'),
}

// Your own starting profiles can live in src/lib/presets.local.ts, which git ignores.
// When that file exports NAMED_PRESETS, the app starts with those instead of the samples above.
const local = import.meta.glob<{ NAMED_PRESETS?: NamedPreset[] }>('./presets.local.ts', { eager: true })
const localPresets = Object.values(local)[0]?.NAMED_PRESETS

export const NAMED_PRESETS: NamedPreset[] = localPresets?.length ? localPresets : [WORK_PRESET, PERSONAL_PRESET, SCHOOL_PRESET]

/** A blank signature for a profile you add yourself. */
export const BLANK_DATA: SignatureData = { ...DEFAULT_DATA, name: '', title: '', company: '', email: '', website: '' }

/** Starting details of the first profile. Kept for compatibility with earlier exports. */
export function defaultPreset(): SignatureData {
  return NAMED_PRESETS[0].build()
}
