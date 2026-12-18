export type TemplateId =
  | 'classicBar'
  | 'cleanRows'
  | 'bandHeader'
  | 'compactLine'
  | 'cardCentered'
  | 'minimalMono'
  | 'darkCard'
  | 'gradientEdge'
  | 'twoColumn'
  | 'stackCenter'
  | 'cesCard'

export type FontKey = 'sansSerif' | 'arial' | 'helvetica' | 'googleSans' | 'georgia' | 'times' | 'verdana' | 'tahoma' | 'trebuchet' | 'courier'
export type PicturePosition = 'left' | 'right' | 'top' | 'bottom'
export type IconShape = 'square' | 'rounded' | 'circle' | 'plain'
export type ImageShape = 'square' | 'rounded' | 'circle'
/** Mark between title and company, and between items on one-line layouts. */
export type Separator = 'dot' | 'pipe' | 'slash' | 'dash' | 'none'
/** Small label in front of each contact line: none, a letter (P, M, E, W, A) or the word. */
export type LabelStyle = 'none' | 'letter' | 'word'
export type FieldKey = 'phone' | 'mobile' | 'email' | 'website' | 'address'

export interface BannerData {
  imageUrl: string
  linkUrl: string
}

export interface CtaData {
  text: string
  url: string
}

export interface BadgeData {
  enabled: boolean
  text: string
}

export interface SignatureData {
  /** Line above the name, like "Best," or "Thanks,". Empty hides it. */
  signoff: string
  name: string
  pronouns: string
  title: string
  company: string
  /** One free line under the title. Empty hides it. */
  tagline: string
  phone: string
  mobile: string
  email: string
  website: string
  address: string
  photoUrl: string
  logoUrl: string
  /** Hand-written signature image (transparent PNG or GIF), shown above the name. */
  handwrittenUrl: string
  socials: Record<string, string>
  banner: BannerData
  cta: CtaData
  badge: BadgeData
  disclaimer: string
  /** Optional "Sent with SigFree" line, off by default. */
  watermark: boolean
}

export interface StyleOpts {
  template: TemplateId
  font: FontKey

  /* Colors. Six digit hex. bgColor may also be '' for no background (best for dark mode). */
  accent: string
  textColor: string
  mutedColor: string
  nameColor: string
  linkColor: string
  bgColor: string

  /* Text. */
  baseSize: number
  nameSize: number
  titleSize: number
  nameBold: boolean
  /** Line spacing as a percent of the text size. Rendered as whole pixels. */
  lineSpacing: number
  separator: Separator
  labelStyle: LabelStyle
  /** Contact lines, top to bottom. Comma separated FieldKey list. A missing key is hidden. */
  fieldOrder: string

  /* Pictures. */
  photoPosition: PicturePosition
  logoPosition: PicturePosition
  photoShape: ImageShape
  logoShape: ImageShape
  photoSize: number
  logoSize: number
  pictureGap: number

  /* Box. */
  /** How much of the page shows through the box color, in percent. 0 is solid. */
  bgSeeThrough: number
  signatureWidth: number
  padding: number
  showBorder: boolean
  borderColor: string
  borderWidth: number
  borderRadius: number
  /** Thin line between the name block and the contact lines. */
  divider: boolean
  dividerColor: string

  /* Social icons. */
  iconSize: number
  iconGap: number
  iconShape: IconShape
  /** 'brand' uses each network's own color; otherwise a hex color for every icon. */
  iconColor: string

  /* Button. */
  buttonColor: string
  buttonTextColor: string
  buttonRadius: number
  buttonPadX: number
  buttonPadY: number
  buttonSize: number

  /* Banner. */
  bannerRadius: number

  /** Kept so old saved styles still load. Not used in the output any more. */
  hoverIcons: boolean
}

/** Lowest and highest allowed value for every number in StyleOpts. One list for the sliders and the checks. */
export const RANGES = {
  baseSize: [10, 18],
  nameSize: [12, 32],
  titleSize: [10, 22],
  lineSpacing: [110, 200],
  photoSize: [32, 160],
  logoSize: [32, 200],
  pictureGap: [0, 40],
  signatureWidth: [320, 720],
  padding: [0, 32],
  bgSeeThrough: [0, 100],
  borderWidth: [1, 6],
  borderRadius: [0, 40],
  iconSize: [14, 36],
  iconGap: [0, 20],
  buttonRadius: [0, 24],
  buttonPadX: [6, 32],
  buttonPadY: [3, 18],
  buttonSize: [10, 18],
  bannerRadius: [0, 24],
} as const satisfies Partial<Record<keyof StyleOpts, readonly [number, number]>>

export type RangeKey = keyof typeof RANGES

export const TEMPLATE_META: Record<TemplateId, { label: string }> = {
  cesCard: { label: 'Photo Card' },
  classicBar: { label: 'Classic Bar' },
  cleanRows: { label: 'Clean Rows' },
  bandHeader: { label: 'Band Header' },
  compactLine: { label: 'Compact Line' },
  cardCentered: { label: 'Card' },
  minimalMono: { label: 'Minimal Mono' },
  darkCard: { label: 'Dark Card' },
  gradientEdge: { label: 'Top Line' },
  twoColumn: { label: 'Two Column' },
  stackCenter: { label: 'Stack Center' },
}

/** Corner rounding a layout is drawn with when you pick it while the box corners are straight. */
export const LAYOUT_CORNERS: Partial<Record<TemplateId, number>> = { cardCentered: 10, darkCard: 12 }

/**
 * `safe` is a stack every computer already has. Outlook copies use it,
 * because old Outlook falls back to Times New Roman when the first font is missing.
 */
export const FONT_STACKS: Record<FontKey, { label: string; stack: string; safe: string }> = {
  // Each device's own sans serif: San Francisco on Apple, Segoe UI on Windows, Roboto on Android. Outlook copies use Arial.
  sansSerif: { label: 'Sans Serif', stack: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif", safe: 'Arial, Helvetica, sans-serif' },
  arial: { label: 'Arial', stack: 'Arial, Helvetica, sans-serif', safe: 'Arial, Helvetica, sans-serif' },
  helvetica: { label: 'Helvetica', stack: 'Helvetica, Arial, sans-serif', safe: 'Arial, Helvetica, sans-serif' },
  googleSans: { label: 'Google Sans', stack: "'Google Sans', Arial, Helvetica, sans-serif", safe: 'Arial, Helvetica, sans-serif' },
  verdana: { label: 'Verdana', stack: 'Verdana, Geneva, sans-serif', safe: 'Verdana, Geneva, sans-serif' },
  tahoma: { label: 'Tahoma', stack: 'Tahoma, Geneva, sans-serif', safe: 'Tahoma, Geneva, sans-serif' },
  trebuchet: { label: 'Trebuchet', stack: "'Trebuchet MS', Helvetica, sans-serif", safe: "'Trebuchet MS', Helvetica, sans-serif" },
  georgia: { label: 'Georgia', stack: "Georgia, 'Times New Roman', serif", safe: "Georgia, 'Times New Roman', serif" },
  times: { label: 'Times New Roman', stack: "'Times New Roman', Times, serif", safe: "'Times New Roman', Times, serif" },
  courier: { label: 'Courier', stack: "'Courier New', Courier, monospace", safe: "'Courier New', Courier, monospace" },
}

export const SEPARATORS: Record<Separator, { label: string; mark: string }> = {
  dot: { label: 'Dot', mark: '·' },
  pipe: { label: 'Bar', mark: '|' },
  slash: { label: 'Slash', mark: '/' },
  dash: { label: 'Dash', mark: '-' },
  none: { label: 'Space', mark: '' },
}

export const FIELD_LABELS: Record<FieldKey, { label: string; letter: string }> = {
  phone: { label: 'Phone', letter: 'P' },
  mobile: { label: 'Mobile', letter: 'M' },
  email: { label: 'Email', letter: 'E' },
  website: { label: 'Website', letter: 'W' },
  address: { label: 'Address', letter: 'A' },
}

export const FIELD_KEYS = Object.keys(FIELD_LABELS) as FieldKey[]

export const ICON_RADII: Record<IconShape, (size: number) => number> = {
  square: () => 0,
  rounded: () => 8,
  circle: (size) => Math.round(size / 2),
  plain: () => 0,
}

/** Corner rounding in pixels for a picture of this shape and width. */
export const IMAGE_RADII: Record<ImageShape, (size: number) => number> = {
  square: () => 0,
  rounded: () => 8,
  circle: (size) => Math.round(size / 2),
}

/** Real pixel size of a hosted picture, keyed by its URL. Lets every img carry a width and a height. */
export type ImageSizes = Record<string, { w: number; h: number }>

/** Parts of a signature the preview can point at. Only present when RenderOptions.marks is on. */
export type SignaturePart = 'box' | 'signoff' | 'name' | 'title' | 'contact' | 'photo' | 'logo' | 'icons' | 'button' | 'badge' | 'banner' | 'disclaimer'

export interface RenderOptions {
  /** Use the `safe` font stack. For Outlook copies. */
  safeFonts?: boolean
  sizes?: ImageSizes
  /** Preview only: adds data-part="<SignaturePart>" to each part so a click can open its controls. Never on for copies. */
  marks?: boolean
}
