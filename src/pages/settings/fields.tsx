import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { Icon, Row, matches, useFilter } from '../../components/ui'
import type { IconName } from '../../components/icons'

/**
 * A time in seconds: slider plus a box that takes typing. The value is stored in milliseconds (scale 1000)
 * or in seconds (scale 1). The box shows at most one decimal, so 0.35 becomes 0.4 and never 0.30000000000000004.
 */
export function SecondsField({ label, value, scale, min, max, step, onChange, changed, onReset, keywords }: {
  label: string; value: number; scale: 1 | 1000; min: number; max: number; step: number
  onChange: (value: number) => void; changed?: boolean; onReset?: () => void; keywords?: string
}) {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const stepUnits = Math.max(1, Math.round(step * scale))
  const decimals = step < 1 ? 1 : 0
  const show = (units: number) => String(Number((units / scale).toFixed(decimals)))
  const toUnits = (seconds: number) => Math.min(max, Math.max(min, Math.round(Math.round(seconds * scale) / stepUnits) * stepUnits))
  const set = (units: number) => { if (units !== value) onChange(units) }

  // Only typed text is saved, so tabbing through the box never changes the value.
  const commit = () => {
    if (draft === null) return
    setDraft(null)
    const text = draft.trim().replace(',', '.').replace(/\s*(?:s|secs?|seconds?)$/i, '')
    const seconds = Number(text)
    if (text && Number.isFinite(seconds)) set(toUnits(seconds))
  }

  return <Row label={label} htmlFor={id} changed={changed} onReset={() => { setDraft(null); onReset?.() }} keywords={keywords}>
    <div className="number">
      <input type="range" min={min / scale} max={max / scale} step={step} value={value / scale} aria-label={label} aria-valuetext={`${show(value)} seconds`}
        onChange={e => { setDraft(null); set(toUnits(Number(e.target.value))) }} />
      <span className="number-box">
        <input id={id} inputMode="decimal" autoComplete="off" value={draft ?? show(value)}
          onChange={e => setDraft(e.target.value)} onBlur={commit}
          onKeyDown={e => {
            if (e.key === 'Enter') commit()
            else if (e.key === 'Escape' && draft !== null) { e.stopPropagation(); setDraft(null) }
            else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              setDraft(null)
              set(toUnits(value / scale + (e.key === 'ArrowUp' ? step : -step) * (e.shiftKey ? 10 : 1)))
            }
          }} />
        <span className="unit">s</span>
      </span>
    </div>
  </Row>
}

/** A full-width line (buttons, a status, a note) that Find treats like a setting: it hides when its words do not match. */
export function FindRow({ words, className, children }: { words: string; className?: string; children: ReactNode }) {
  const query = useFilter()
  if (!matches(query, words)) return null
  return <div className={['row', 'set-free', className].filter(Boolean).join(' ')}>{children}</div>
}

/** A label with a short value beside it, like a date. */
export function ValueRow({ label, words, children }: { label: string; words?: string; children: ReactNode }) {
  const query = useFilter()
  if (!matches(query, label, words)) return null
  return <div className="row set-value">
    <span className="row-label">{label}</span>
    <span className="set-value-text">{children}</span>
  </div>
}

/** A label with a list under it. */
export function BlockRow({ label, words, children }: { label: string; words?: string; children: ReactNode }) {
  const query = useFilter()
  if (!matches(query, label, words)) return null
  return <div className="row set-block">
    <div className="row-head"><span className="row-label">{label}</span></div>
    <div className="set-block-body">{children}</div>
  </div>
}

/** One line with an icon: a warning or a short fact. No box, so it never sits as a box inside a box. */
export function Note({ tone = 'warn', icon, children, action }: { tone?: 'warn' | 'bad' | 'info'; icon?: IconName; children: ReactNode; action?: ReactNode }) {
  return <div className={`set-note set-note-${tone}`} role={tone === 'bad' ? 'alert' : tone === 'warn' ? 'status' : undefined}>
    <Icon name={icon ?? (tone === 'info' ? 'info' : 'triangleAlert')} />
    <span className="set-note-text">{children}</span>
    {action ? <span className="set-note-action">{action}</span> : null}
  </div>
}
