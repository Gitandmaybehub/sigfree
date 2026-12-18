/** Measure once on the next frame. Writing sizes during a ResizeObserver delivery can trigger a loop in Safari. */
export function nextFrameResize(update: () => void) {
  let frame: number | undefined
  const observer = new ResizeObserver(() => {
    if (frame !== undefined) return
    frame = requestAnimationFrame(() => { frame = undefined; update() })
  })
  return {
    observe: (element: Element) => observer.observe(element),
    disconnect: () => { observer.disconnect(); if (frame !== undefined) cancelAnimationFrame(frame) },
  }
}
