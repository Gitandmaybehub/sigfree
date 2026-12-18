import { nextFrameResize } from '../lib/resize'
import { useDeferredValue, useLayoutEffect, useMemo, useRef } from 'react'
import type { ImageSizes, SignatureData, StyleOpts, TemplateId } from '../types'
import { TEMPLATE_META } from '../types'
import type { IconUrls } from '../lib/icons'
import { pickLayout, renderSignature } from '../lib/render'
import '../pages/edit/sections.css'

const ORDER = Object.keys(TEMPLATE_META) as TemplateId[]

/** Moves the choice with the arrow keys, Home and End, like a row of radio buttons. */
function arrowStep(key: string, index: number, count: number): number | null {
  if (key === 'ArrowRight' || key === 'ArrowDown') return (index + 1) % count
  if (key === 'ArrowLeft' || key === 'ArrowUp') return (index - 1 + count) % count
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return null
}

/**
 * Every layout drawn small with your real details, so you choose by picture instead of by name.
 * With `pictures` off, the layouts show as name chips only.
 */
export default function TemplatePicker({ data, style, icons, sizes, value, onPick, pictures = true }: {
  data: SignatureData; style: StyleOpts; icons: IconUrls; sizes: ImageSizes
  value: TemplateId; onPick: (template: TemplateId) => void; pictures?: boolean
}) {
  const group = useRef<HTMLDivElement>(null)
  // The small pictures follow typing a moment later, so typing never waits for 11 drawings.
  const lateData = useDeferredValue(data)
  const lateStyle = useDeferredValue(style)
  const lateIcons = useDeferredValue(icons)
  const lateSizes = useDeferredValue(sizes)
  // Settings that only change `template` are left out of the key; a pick redraws the tiles once, for the chosen tile.
  const styleKey = JSON.stringify({ ...lateStyle, template: '' })
  // Each drawing is kept as one object, so React only rewrites a tile's HTML when its drawing really changed.
  const drawings = useMemo(() => {
    if (!pictures) return null
    const base = JSON.parse(styleKey) as StyleOpts
    // The chosen layout shows as it is; every other one shows as a pick would draw it.
    return Object.fromEntries(ORDER.map(template => {
      let html = ''
      try { html = renderSignature(lateData, { ...base, ...(template === value ? { template } : pickLayout(base, template)) }, lateIcons, { sizes: lateSizes }) } catch { /* A broken style draws an empty tile. */ }
      return [template, { __html: html }]
    })) as Record<TemplateId, { __html: string }>
  }, [pictures, lateData, styleKey, lateIcons, lateSizes, value])

  // Each drawing shrinks to fit its tile. One measuring pass after drawing and after any width change.
  useLayoutEffect(() => {
    const root = group.current
    if (!root || !drawings) return
    const fit = () => {
      for (const thumb of root.querySelectorAll<HTMLElement>('.sec-thumb')) {
        const art = thumb.firstElementChild as HTMLElement | null
        if (!art) continue
        const width = art.offsetWidth, height = art.offsetHeight
        if (!width || !height) continue
        const scale = Math.min((thumb.clientWidth - 16) / width, (thumb.clientHeight - 16) / height, 1)
        art.style.setProperty('--sec-scale', String(Math.max(0.05, scale)))
      }
    }
    fit()
    // Watches the tiles for width changes, and each drawing for pictures that load late and make it taller.
    const observer = nextFrameResize(fit)
    observer.observe(root)
    root.querySelectorAll('.sec-thumb-art').forEach(art => observer.observe(art))
    return () => observer.disconnect()
  }, [drawings])

  const keys = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = arrowStep(event.key, index, ORDER.length)
    if (next === null) return
    event.preventDefault()
    onPick(ORDER[next])
    group.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus()
  }

  if (!drawings) {
    return <div ref={group} className="tiles sec-layout-chips" role="radiogroup" aria-label="Layout">
      {ORDER.map((template, index) => <button key={template} type="button" role="radio" aria-checked={value === template}
        tabIndex={value === template ? 0 : -1} className={value === template ? 'chip active' : 'chip'}
        onClick={() => onPick(template)} onKeyDown={event => keys(event, index)}>{TEMPLATE_META[template].label}</button>)}
    </div>
  }

  return <div ref={group} className="tiles sec-layouts" role="radiogroup" aria-label="Layout">
    {ORDER.map((template, index) => <button key={template} type="button" role="radio" aria-checked={value === template}
      tabIndex={value === template ? 0 : -1} className={value === template ? 'sec-tile active' : 'sec-tile'}
      onClick={() => onPick(template)} onKeyDown={event => keys(event, index)}>
      <span className="sec-thumb" aria-hidden="true" inert>
        <span className="sec-thumb-art" dangerouslySetInnerHTML={drawings[template]} />
      </span>
      <span className="sec-tile-name">{TEMPLATE_META[template].label}</span>
    </button>)}
  </div>
}
