import { nextFrameResize } from '../../lib/resize'
/* Helpers for the Install page (src/pages/InstallPage.tsx and its parts in this folder). */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSigfree } from '../../state/store'
import { ApiError, errorText } from '../../lib/api'
import type { AppSettings } from '../../lib/appSettings'
import { exportPlainText } from '../../lib/exporters'
import { signatureHtmlToText } from '../../lib/freeform'
import { SOCIALS, iconKey, parseSocialValue } from '../../lib/icons'
import type { IconUrls } from '../../lib/icons'
import { fixMessage, isFallbackIcon, neededIconKeys, pictureCount, profilePictures, withoutLocalPictures } from '../../lib/output'
import type { Profile } from '../../lib/storage'

export { pictureCount, withoutLocalPictures }

/** The signature as plain text: contact details and links, one per line. */
export function plainText(profile: Profile): string {
  return profile.freeform.enabled ? signatureHtmlToText(profile.freeform.html) : exportPlainText(profile.data, profile.style)
}

/** A file name from the signature's name, like lee-studio-signature.html. */
export function fileName(label: string): string {
  const base = label.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  return `${base || 'email'}-signature.html`
}

/** Smooth scrolling only when motion is on in Settings, or when the Mac does not ask for less motion. */
export function smoothMotion(motion: AppSettings['motion']): boolean {
  return motion === 'on' || (motion === 'system' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
}

/** Reads one remembered choice. Private windows can block storage, so the default is used then. */
export function remembered<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = localStorage.getItem(key)
    return value && (allowed as readonly string[]).includes(value) ? value as T : fallback
  } catch { return fallback }
}

export function remember(key: string, value: string): void {
  try { localStorage.setItem(key, value) } catch { /* Remembered again once storage works. */ }
}

/** How many per row the choices may use: all in one row, or a number they divide into, so no row has a gap. */
const evenCounts = (count: number) => [...Array(count).keys()].map(index => count - index).filter(cols => count % cols === 0)

/**
 * Lays out the choices of a Segmented inside the returned element in even rows: one row when every choice fits at
 * the width of the longest one, else the next count the choices divide into (6 as 3 by 2, 4 as 2 by 2, 3 as a column).
 * Sets --cols on the element; install.css does the rest.
 */
export function useEvenColumns<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const fit = useCallback(() => {
    const box = ref.current
    const group = box?.querySelector<HTMLElement>('.segmented')
    const choices = group ? [...group.querySelectorAll<HTMLElement>('.seg')] : []
    if (!box || !group || !choices.length) return
    const px = (value: string) => parseFloat(value) || 0
    const seg = getComputedStyle(choices[0])
    const frame = getComputedStyle(group)
    // The words and any icon of each choice at their full size, even when a narrow column cuts the words short now.
    const content = (choice: HTMLElement) => {
      const parts = [...choice.children]
      return parts.reduce((sum, part) => sum + Math.max(part.scrollWidth, part.getBoundingClientRect().width), 0) + Math.max(0, parts.length - 1) * px(seg.columnGap)
    }
    const need = Math.max(...choices.map(content)) + px(seg.paddingLeft) + px(seg.paddingRight) + 2
    const room = group.clientWidth - px(frame.paddingLeft) - px(frame.paddingRight)
    const gap = px(frame.columnGap)
    const cols = evenCounts(choices.length).find(count => count * need + (count - 1) * gap <= room) ?? 1
    if (box.style.getPropertyValue('--cols') !== String(cols)) box.style.setProperty('--cols', String(cols))
    box.dataset.rows = String(Math.ceil(choices.length / cols))
  }, [])
  // Labels and text size can change on any render; measuring a few words is cheap.
  useLayoutEffect(fit)
  useEffect(() => {
    const box = ref.current
    if (!box) return
    let width = box.clientWidth
    const observer = nextFrameResize(() => { if (box.clientWidth !== width) { width = box.clientWidth; fit() } })
    observer.observe(box)
    // Inter arrives a moment after the page, and its words are a little wider than the stand-in font.
    let live = true
    document.fonts?.ready.then(() => { if (live) fit() }).catch(() => {})
    return () => { live = false; observer.disconnect() }
  }, [fit])
  return ref
}

/**
 * Uploads the social icons a signature needs, so copies link to SigFree's own icons instead of the plain web ones.
 * The open signature is already handled by the app; this covers the others. True while icons are still on the way.
 * Without picture storage nothing waits: the plain web icons stay in and every copy still works.
 */
export function useReadyIcons(profile: Profile): boolean {
  const { ensureIcons, icons, iconPending, workspace, status } = useSigfree()
  const own = profile.id === workspace.active
  const storageReady = status ? status.storage.ok : null
  const needed = neededIconKeys(profile).join(',')
  const missing = needed ? needed.split(',').filter(key => !icons[key]).length : 0
  const latest = useRef({ profile, icons })
  useEffect(() => { latest.current = { profile, icons } })
  const [running, setRunning] = useState('')
  useEffect(() => {
    if (own || storageReady === false || !needed) return
    const { profile: item, icons: known } = latest.current
    if (!needed.split(',').some(key => !known[key])) return
    let live = true
    // oxlint-disable-next-line react/set-state-in-effect -- the buttons wait while the icons upload.
    setRunning(item.id)
    ensureIcons([item]).catch(() => { /* The plain web icons stay in. */ }).finally(() => { if (live) setRunning('') })
    return () => { live = false }
  }, [needed, own, storageReady, ensureIcons])
  return (running === profile.id && missing > 0) || (own && iconPending > 0)
}

export interface Fixer { fix: () => Promise<void>; fixing: boolean }

/** Fix for pictures email apps cannot load: repairs old links and uploads pictures saved only in this browser. */
export function useFixPictures(): Fixer {
  const { fixPictures, notify, go } = useSigfree()
  const [fixing, setFixing] = useState(false)
  const fix = useCallback(async () => {
    setFixing(true)
    try {
      const { repaired, uploaded, left } = await fixPictures()
      notify(fixMessage(repaired + uploaded, left), left ? 'error' : 'info')
    } catch (error) {
      const storage = error instanceof ApiError && error.code === 'storage'
      notify(errorText(error), 'error', storage ? { label: 'Set up', run: () => go('settings', 'storage') } : undefined)
    } finally { setFixing(false) }
  }, [fixPictures, notify, go])
  return { fix, fixing }
}

/** One picture in a signature. `section` is the editor section that changes it; `drawn` marks SigFree's own social icons. */
export interface PictureItem { url: string; name: string; section: string; drawn: boolean }

const CUSTOM_ICON = /^\s*icon:([^|]*)\|/is

/** Every picture this signature uses, named by what it is. Google's stand-in icons are left out. */
export function pictureList(profile: Profile, icons: IconUrls): PictureItem[] {
  const named = new Map<string, Omit<PictureItem, 'url'>>()
  const add = (url: string, name: string, section: string, drawn = false) => { if (url && !named.has(url)) named.set(url, { name, section, drawn }) }
  const data = profile.data
  add(data.photoUrl, 'Photo', 'photo')
  add(data.logoUrl, 'Logo', 'logo')
  add(data.handwrittenUrl, 'Handwritten signature', 'handwritten')
  add(data.banner.imageUrl, 'Banner', 'banner')
  for (const network of SOCIALS) {
    const raw = data.socials[network.key] ?? ''
    const custom = CUSTOM_ICON.exec(raw)?.[1].trim()
    if (custom) add(custom, `${network.label} icon`, 'socials')
    const parsed = parseSocialValue(network, raw)
    if (parsed && !parsed.custom && !profile.freeform.enabled) {
      const url = icons[iconKey(network.key, profile.style.iconColor, profile.style.iconShape)]
      if (url) add(url, `${network.label} icon`, 'socials', true)
    }
  }
  let other = 0
  return profilePictures(profile, icons)
    .filter(url => !isFallbackIcon(url))
    .map(url => ({ url, ...(named.get(url) ?? { name: `Picture ${++other}`, section: '', drawn: false }) }))
}
