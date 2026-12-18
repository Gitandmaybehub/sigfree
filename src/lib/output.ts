import type { ImageSizes } from '../types'
import type { IconUrls } from './icons'
import { SOCIALS, iconKey, parseSocialValue } from './icons'
import { renderSignature, esc } from './render'
import type { Profile } from './storage'

export interface OutputOptions {
  /** Arial-first fonts, for Outlook. */
  safeFonts?: boolean
  /** Preview only: lets a click on a part find its controls. */
  marks?: boolean
}

/** The signature HTML for one profile. Never throws: a broken style gives an empty string. */
export function signatureHtml(profile: Profile, icons: IconUrls, sizes: ImageSizes, options: OutputOptions = {}): string {
  if (profile.freeform.enabled) return profile.freeform.html
  try {
    return renderSignature(profile.data, profile.style, icons, { sizes, safeFonts: options.safeFonts, marks: options.marks })
  } catch (error) {
    console.error('SigFree could not draw this signature', error)
    return ''
  }
}

const decode = (value: string) => value.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

/** Links that only work in this browser (pictures not uploaded yet). */
export const isLocalPicture = (url: string) => /^(data|blob):/i.test(url)

/** Pictures saved only in this browser cannot load in email apps, so copies, files and Mail leave them out. */
export const withoutLocalPictures = (html: string) => html.replace(/<img\b[^>]*\ssrc="(?:data|blob):[^"]*"[^>]*>/gi, '')

/** Website icons Google draws until SigFree's own icons are ready. Not worth checking. */
export const isFallbackIcon = (url: string) => url.startsWith('https://www.google.com/s2/favicons')

/** Calls `change` on every picture link a profile holds and returns the profile with the new links. */
export function mapProfilePictures(profile: Profile, change: (url: string, freeform: boolean) => string): Profile {
  const swap = (url: string, freeform = false) => (url ? change(url, freeform) : url)
  const data = { ...profile.data }
  data.photoUrl = swap(data.photoUrl)
  data.logoUrl = swap(data.logoUrl)
  data.handwrittenUrl = swap(data.handwrittenUrl)
  data.banner = { ...data.banner, imageUrl: swap(data.banner.imageUrl) }
  const socials: Record<string, string> = {}
  for (const [key, raw] of Object.entries(data.socials)) {
    // A custom icon is written as icon:<picture link>|<profile link>.
    const match = /^(\s*icon:)([^|]*)(\|.*)$/is.exec(raw)
    socials[key] = match ? `${match[1]}${swap(match[2].trim())}${match[3]}` : raw
  }
  data.socials = socials
  const html = profile.freeform.html.replace(/(<img\b[^>]*?\ssrc=")([^"]*)(")/gi, (_all, start: string, url: string, end: string) => start + esc(swap(decode(url), true)) + end)
  return { ...profile, data, freeform: { ...profile.freeform, html } }
}

/** Every picture link a profile uses, including its drawn social icons. */
export function profilePictures(profile: Profile, icons: IconUrls): string[] {
  const found = new Set<string>()
  mapProfilePictures(profile, (url, freeform) => {
    if (profile.freeform.enabled === freeform) found.add(url)
    return url
  })
  if (!profile.freeform.enabled) {
    for (const key of neededIconKeys(profile)) if (icons[key]) found.add(icons[key])
  }
  return [...found].filter(Boolean)
}

/** The drawn icons a profile needs: one per social link without its own picture, in its color and shape. */
export function neededIconKeys(profile: Profile): string[] {
  if (profile.freeform.enabled) return []
  return SOCIALS
    .filter(network => parseSocialValue(network, profile.data.socials[network.key] ?? '')?.custom === false)
    .map(network => iconKey(network.key, profile.style.iconColor, profile.style.iconShape))
}

/** Splits an icon key back into its parts. */
export function iconParts(key: string): { network: string; color: string; shape: string } {
  const [network = '', color = '', shape = ''] = key.split('|')
  return { network, color, shape }
}

/** Turns a picture saved in this browser into a file that can be uploaded. */
export async function fileFromLocal(url: string, name = 'picture'): Promise<File> {
  const blob = await (await fetch(url)).blob()
  const extension = blob.type === 'image/png' ? 'png' : blob.type === 'image/gif' ? 'gif' : blob.type === 'image/webp' ? 'webp' : 'jpg'
  return new File([blob], `${name}.${extension}`, { type: blob.type || 'image/jpeg' })
}

/** SHA-256 of the HTML, first 16 letters. Matches what the server reports for Mail's signature files. */
export async function htmlHash(html: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(html))
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('').slice(0, 16)
}

/** Readable size, like 38 KB or 1.2 MB. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** Date and time in plain words, 12-hour clock. */
export function formatWhen(time: number): string {
  if (!time) return ''
  return new Date(time).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })
}

export const pictureCount = (count: number) => count === 1 ? '1 picture' : `${count} pictures`

export function fixMessage(fixed: number, left: number): string {
  if (!left) return fixed ? `Fixed ${pictureCount(fixed)}.` : 'Every picture works now.'
  const rest = left === 1 ? '1 picture still needs a new upload.' : `${left} pictures still need a new upload.`
  return fixed ? `Fixed ${pictureCount(fixed)}. ${rest}` : rest
}
