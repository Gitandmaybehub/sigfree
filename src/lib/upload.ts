import { api } from './api'
import type { HostedImage } from './api'

const MAX_BYTES = 5 * 1024 * 1024

/** Hosts picture bytes as they are. Returns the public link and the real size. */
export function hostImage(image: Blob, maxPx?: number): Promise<HostedImage> {
  return api.uploadImage(image, maxPx)
}

const isHeic = (file: File) => /\.hei[cf]$/i.test(file.name) || ['image/heic', 'image/heif'].includes(file.type)

/**
 * Prepares a picture for email and hosts it.
 * JPG, PNG and WebP shrink so the longest side is at most `maxPx` (twice the size shown, for sharp phone screens).
 * `shownWidth` is for a picture as wide as the signature. It keeps twice that width when `maxPx` is smaller.
 * GIF keeps its animation. HEIC converts on the Mac. WebP becomes PNG or JPG, because Outlook cannot show WebP.
 */
export async function uploadPhoto(file: File, maxPx = 480, shownWidth = 0): Promise<HostedImage> {
  if (file.size > MAX_BYTES) throw new Error('Choose a picture smaller than 5 MB.')
  const heic = isHeic(file)
  if (!heic && !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type)) {
    throw new Error('Choose a JPG, PNG, GIF, WebP or HEIC picture.')
  }
  if (heic) return hostImage(file, shownWidth * 2)
  if (file.type === 'image/gif') return hostImage(file)
  let bitmap: ImageBitmap
  try { bitmap = await createImageBitmap(file) } catch { throw new Error('This picture is damaged or cannot be read. Choose another one.') }
  try {
    const scale = Math.min(1, Math.max(maxPx, shownWidth * 2) / Math.max(bitmap.width, bitmap.height))
    // A small JPG or PNG is sent untouched, so the same picture always gets the same link.
    if (scale === 1 && file.type !== 'image/webp') return hostImage(file)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Could not read this picture.')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const keepClear = file.type === 'image/png' || file.type === 'image/webp'
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('Could not resize this picture.')), keepClear ? 'image/png' : 'image/jpeg', 0.88))
    return hostImage(blob)
  } finally { bitmap.close() }
}
