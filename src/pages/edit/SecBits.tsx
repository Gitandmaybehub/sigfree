import type { ReactNode } from 'react'
import { Button, IconButton, Row, StatusLine, matches, useFilter } from '../../components/ui'
import type { FieldKey } from '../../types'
import { FIELD_KEYS, FIELD_LABELS, TEMPLATE_META } from '../../types'
import { parseFieldOrder } from '../../lib/validation'
import type { SecKit } from './secShared'
import './sections.css'

/** Content with no label of its own that Find still finds by these words. */
export function SecKeep({ words, children, part, className }: { words: string; children: ReactNode; part?: string; className?: string }) {
  const query = useFilter()
  if (!matches(query, words)) return null
  return <div className={['row', className].filter(Boolean).join(' ')} data-part={part}>{children}</div>
}

/**
 * Which contact lines show, and in what order. Shown lines come first in their order;
 * hidden ones wait below and join at the bottom when switched on.
 */
export function SecOrder({ value, onChange, changed, onReset }: { value: string; onChange: (value: string) => void; changed: boolean; onReset: () => void }) {
  const shown = parseFieldOrder(value)
  const hidden = FIELD_KEYS.filter(key => !shown.includes(key))
  const save = (list: FieldKey[]) => onChange(list.join(','))
  const move = (index: number, step: number) => {
    const next = [...shown]
    const [item] = next.splice(index, 1)
    next.splice(index + step, 0, item)
    save(next)
  }
  const words = ['contact lines hide order move up down', ...FIELD_KEYS.map(key => FIELD_LABELS[key].label)].join(' ')
  return <Row label="Show and order" changed={changed} onReset={onReset} part="contact" keywords={words}>
    <div className="sec-order">
      {[...shown, ...hidden].map(key => {
        const index = shown.indexOf(key)
        const on = index >= 0
        const name = FIELD_LABELS[key].label
        return <div key={key} className={on ? 'sec-order-item' : 'sec-order-item is-off'}>
          <span className="sec-order-name">{name}</span>
          <IconButton icon="arrowUp" label={`Move ${name} up`} disabled={!on || index === 0} onClick={() => move(index, -1)} />
          <IconButton icon="arrowDown" label={`Move ${name} down`} disabled={!on || index === shown.length - 1} onClick={() => move(index, 1)} />
          <button type="button" role="switch" className="switch" aria-checked={on} aria-label={`Show ${name}`}
            onClick={() => save(on ? shown.filter(item => item !== key) : [...shown, key])}><span /></button>
        </div>
      })}
    </div>
  </Row>
}

/** A short line when the chosen layout leaves something out, with the way to show it. */
export function SecLayoutNote({ kit, what, text }: { kit: SecKit; what: string; text?: string }) {
  const layout = TEMPLATE_META[kit.style.template].label
  return <SecKeep words={`${what} picture layout photo card`} className="sec-note">
    <StatusLine tone="idle">{text ?? `${layout} does not show the ${what}.`}</StatusLine>
    <Button small onClick={() => kit.patchStyle({ template: 'cesCard' })}>Use Photo Card</Button>
  </SecKeep>
}
