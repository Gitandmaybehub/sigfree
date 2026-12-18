import type { MouseEvent } from 'react'
import type { SignaturePart } from '../types'

/**
 * Shows signature HTML the way an email shows it: on a white (or dark) page, outside the app's own styles.
 * With `onPart`, a click on a part of the signature reports which part it was.
 */
export default function Paper({ html, dark, phone, onPart, label = 'Signature preview', className }: {
  html: string; dark?: boolean; phone?: boolean; onPart?: (part: SignaturePart, target: HTMLElement) => void; label?: string; className?: string
}) {
  const click = (event: MouseEvent<HTMLDivElement>) => {
    event.preventDefault()
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-part]')
    if (target && onPart) onPart(target.dataset.part as SignaturePart, target)
  }
  return <div className={['paper', dark && 'dark', phone && 'phone', !onPart && 'no-marks', className].filter(Boolean).join(' ')}>
    <div className="paper-inner" role="document" aria-label={label} onClick={click} dangerouslySetInnerHTML={{ __html: html }} />
  </div>
}
