/* oxlint-disable react/only-export-components -- small shared helpers live beside the controls. */
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ICONS } from './icons'
import type { IconName } from './icons'

/* Shared controls. Every page builds from these so the look stays the same everywhere.
   Plain words, one label per control, a reset arrow only when a value differs from its default. */

export function Icon({ name, size = 16, label }: { name: IconName; size?: number; label?: string }) {
  return <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
    aria-hidden={label ? undefined : true} role={label ? 'img' : undefined} aria-label={label} dangerouslySetInnerHTML={{ __html: ICONS[name] }} />
}

type ButtonKind = 'primary' | 'secondary' | 'quiet' | 'danger'

export function Button({ kind = 'secondary', icon, children, busy, small, className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: ButtonKind; icon?: IconName; busy?: boolean; small?: boolean }) {
  return <button type="button" {...props} disabled={props.disabled || busy} aria-busy={busy || undefined}
    className={['btn', `btn-${kind}`, small && 'btn-small', !children && 'btn-icon', className].filter(Boolean).join(' ')}>
    {busy ? <Icon name="loaderCircle" /> : icon ? <Icon name={icon} /> : null}
    {children ? <span>{children}</span> : null}
  </button>
}

/** Round icon-only button. Always has a name for screen readers and a tooltip. */
export function IconButton({ icon, label, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string }) {
  return <button type="button" {...props} className={['btn', 'btn-quiet', 'btn-icon', props.className].filter(Boolean).join(' ')} aria-label={label} title={label}><Icon name={icon} /></button>
}

/** Small arrow that puts one value back. Hidden while the value already is the default. */
export function ResetButton({ show, onReset, label }: { show: boolean; onReset: () => void; label: string }) {
  if (!show) return <span className="reset-space" aria-hidden="true" />
  return <button type="button" className="reset" onClick={onReset} aria-label={`Reset ${label}`} title={`Reset ${label}`}><Icon name="rotateCcw" size={13} /></button>
}

interface RowProps { label: string; changed?: boolean; onReset?: () => void; children: ReactNode; htmlFor?: string; error?: string; part?: string; keywords?: string }

/* ---------- Find a setting ----------
   Wrap a page in <FilterProvider value={query}>. Rows whose label does not hold the words hide,
   and Sections with no matching row hide. Mark anything else that should stay with data-keep. */
const FilterContext = createContext('')
export const FilterProvider = FilterContext.Provider
export function useFilter(): string { return useContext(FilterContext) }
/** True when every word of the query is in one of the texts. */
export function matches(query: string, ...texts: (string | undefined)[]): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const haystack = texts.filter(Boolean).join(' ').toLowerCase()
  return words.every(word => haystack.includes(word))
}

/** One labeled control. `part` lets a click on the preview find this row. `keywords` are extra words Find matches. */
export function Row({ label, changed, onReset, children, htmlFor, error, part, keywords }: RowProps) {
  const query = useFilter()
  if (!matches(query, label, keywords)) return null
  return <div className={error ? 'row has-error' : 'row'} data-part={part}>
    <div className="row-head">
      <label className="row-label" htmlFor={htmlFor}>{label}</label>
      {onReset ? <ResetButton show={Boolean(changed)} onReset={onReset} label={label} /> : null}
    </div>
    {children}
    {error ? <p className="row-error" role="alert">{error}</p> : null}
  </div>
}

export function TextField({ label, value, onChange, placeholder, type = 'text', changed, onReset, multiline, error, part, maxLength = 500, autoComplete = 'off', keywords }: {
  label: string; value: string; onChange: (value: string) => void; placeholder?: string; type?: string
  changed?: boolean; onReset?: () => void; multiline?: boolean; error?: string; part?: string; maxLength?: number; autoComplete?: string; keywords?: string
}) {
  const id = useId()
  return <Row label={label} htmlFor={id} changed={changed} onReset={onReset} error={error} part={part} keywords={keywords}>
    {multiline
      ? <textarea id={id} className="field" value={value} placeholder={placeholder} maxLength={maxLength} rows={3} onChange={e => onChange(e.target.value)} />
      : <input id={id} className="field" type={type} value={value} placeholder={placeholder} maxLength={maxLength} autoComplete={autoComplete} spellCheck={type === 'text'} onChange={e => onChange(e.target.value)} />}
  </Row>
}

/** Slider with a number box beside it. Both stay in range; the box accepts typing. */
export function NumberField({ label, value, min, max, step = 1, unit = 'px', onChange, changed, onReset, part, keywords }: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string
  onChange: (value: number) => void; changed?: boolean; onReset?: () => void; part?: string; keywords?: string
}) {
  const id = useId()
  const [draft, setDraft] = useState(String(value))
  // oxlint-disable-next-line react/set-state-in-effect -- the box follows the slider and the reset button.
  useEffect(() => { setDraft(String(value)) }, [value])
  const commit = (raw: string) => {
    const number = Number(raw)
    if (raw.trim() === '' || !Number.isFinite(number)) { setDraft(String(value)); return }
    const next = Math.min(max, Math.max(min, Math.round(number / step) * step))
    setDraft(String(next))
    if (next !== value) onChange(next)
  }
  return <Row label={label} htmlFor={id} changed={changed} onReset={onReset} part={part} keywords={keywords}>
    <div className="number">
      <input type="range" min={min} max={max} step={step} value={value} aria-label={label} onChange={e => onChange(Number(e.target.value))} />
      <span className="number-box">
        <input id={id} inputMode="numeric" value={draft} onChange={e => setDraft(e.target.value)} onBlur={e => commit(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') commit((e.target as HTMLInputElement).value)
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); commit(String(value + (e.key === 'ArrowUp' ? step : -step) * (e.shiftKey ? 10 : 1))) }
          }} />
        {unit ? <span className="unit">{unit}</span> : null}
      </span>
    </div>
  </Row>
}

const HEX = /^#[\da-f]{6}$/i

/** Color swatch plus the hex code, which can be typed or pasted. `allowNone` adds a No color choice. */
export function ColorField({ label, value, onChange, changed, onReset, allowNone, noneLabel = 'None', part, keywords }: {
  label: string; value: string; onChange: (value: string) => void; changed?: boolean; onReset?: () => void; allowNone?: boolean; noneLabel?: string; part?: string; keywords?: string
}) {
  const id = useId()
  const [draft, setDraft] = useState(value)
  // oxlint-disable-next-line react/set-state-in-effect -- the code box follows the picker and the reset button.
  useEffect(() => { setDraft(value) }, [value])
  const commit = (raw: string) => {
    let text = raw.trim()
    if (/^[\da-f]{6}$/i.test(text)) text = `#${text}`
    if (/^#?[\da-f]{3}$/i.test(text)) text = '#' + [...text.replace('#', '')].map(c => c + c).join('')
    if (HEX.test(text)) { setDraft(text.toLowerCase()); if (text.toLowerCase() !== value.toLowerCase()) onChange(text.toLowerCase()) }
    else if (allowNone && text === '') onChange('')
    else setDraft(value)
  }
  const none = allowNone && value === ''
  return <Row label={label} htmlFor={id} changed={changed} onReset={onReset} part={part} keywords={keywords}>
    <div className="color">
      <label className={none ? 'swatch swatch-none' : 'swatch'} style={none ? undefined : { background: value }}>
        <input type="color" aria-label={`${label} picker`} value={none ? '#ffffff' : value} onChange={e => onChange(e.target.value)} />
      </label>
      <input id={id} className="field mono" value={draft} placeholder={none ? noneLabel : ''} maxLength={7} spellCheck={false}
        onChange={e => {
          setDraft(e.target.value)
          // A full six digit code shows in the signature right away, before leaving the box.
          const typed = e.target.value.trim().replace(/^#?/, '#').toLowerCase()
          if (HEX.test(typed) && typed !== value.toLowerCase()) onChange(typed)
        }} onBlur={e => commit(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') commit((e.target as HTMLInputElement).value) }} />
      {allowNone ? <button type="button" className={none ? 'chip active' : 'chip'} aria-pressed={none} onClick={() => onChange(none ? '#ffffff' : '')}>{noneLabel}</button> : null}
    </div>
  </Row>
}

export function Toggle({ label, checked, onChange, changed, onReset, part, disabled, keywords }: {
  label: string; checked: boolean; onChange: (value: boolean) => void; changed?: boolean; onReset?: () => void; part?: string; disabled?: boolean; keywords?: string
}) {
  const id = useId()
  const query = useFilter()
  if (!matches(query, label, keywords)) return null
  return <div className="row row-inline" data-part={part}>
    <label className="row-label" htmlFor={id}>{label}</label>
    <span className="row-end">
      {onReset ? <ResetButton show={Boolean(changed)} onReset={onReset} label={label} /> : null}
      <button id={id} type="button" role="switch" aria-checked={checked} disabled={disabled} className="switch" onClick={() => onChange(!checked)}><span /></button>
    </span>
  </div>
}

/** A few choices side by side. Falls back to a menu when there are many. */
export function Segmented<T extends string>({ label, value, options, onChange, changed, onReset, part, hideLabel, keywords }: {
  label: string; value: T; options: readonly { value: T; label: string; icon?: IconName }[]
  onChange: (value: T) => void; changed?: boolean; onReset?: () => void; part?: string; hideLabel?: boolean; keywords?: string
}) {
  const group = <div className="segmented" role="radiogroup" aria-label={label}>
    {options.map(option => <button key={option.value} type="button" role="radio" aria-checked={value === option.value}
      className={value === option.value ? 'seg active' : 'seg'} title={option.label} onClick={() => onChange(option.value)}
      onKeyDown={e => {
        const index = options.findIndex(item => item.value === value)
        const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
        if (!step) return
        e.preventDefault()
        const next = options[(index + step + options.length) % options.length]
        onChange(next.value)
        ;(e.currentTarget.parentElement?.children[options.indexOf(next)] as HTMLElement | undefined)?.focus()
      }}
      tabIndex={value === option.value ? 0 : -1}>
      {option.icon ? <Icon name={option.icon} /> : null}<span>{option.label}</span>
    </button>)}
  </div>
  if (hideLabel) return group
  return <Row label={label} changed={changed} onReset={onReset} part={part} keywords={keywords ?? options.map(option => option.label).join(' ')}>{group}</Row>
}

export function Select<T extends string>({ label, value, options, onChange, changed, onReset, part, keywords }: {
  label: string; value: T; options: readonly { value: T; label: string }[]; onChange: (value: T) => void; changed?: boolean; onReset?: () => void; part?: string; keywords?: string
}) {
  const id = useId()
  return <Row label={label} htmlFor={id} changed={changed} onReset={onReset} part={part} keywords={keywords}>
    <span className="select"><select id={id} value={value} onChange={e => onChange(e.target.value as T)}>
      {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select><Icon name="chevronDown" size={14} /></span>
  </Row>
}

/** A titled group of controls that opens and closes. Remembers its state in the address so links can open it. */
export function Section({ id, title, open: openProp, onToggle, children, actions, count }: {
  id: string; title: string; open: boolean; onToggle: (open: boolean) => void; children: ReactNode; actions?: ReactNode; count?: number
}) {
  const query = useFilter()
  const body = useRef<HTMLDivElement>(null)
  const [empty, setEmpty] = useState(false)
  // While finding, every section opens, and a section whose title and rows all miss hides.
  const titleHit = Boolean(query) && matches(query, title)
  // Runs after every render on purpose: rows inside can appear or hide on any change. It only sets state when the answer flips.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const next = Boolean(query) && !titleHit && !body.current?.querySelector('.row, [data-keep]')
    if (next !== empty) setEmpty(next)
  })
  const open = query ? true : openProp
  if (empty) return <section hidden data-section={id}><div ref={body} hidden>{children}</div></section>
  return <section className={open ? 'section open' : 'section'} id={`section-${id}`} data-section={id}>
    <header className="section-head">
      <button type="button" className="section-toggle" aria-expanded={open} aria-controls={`section-body-${id}`} onClick={() => onToggle(!open)}>
        <Icon name="chevronDown" size={16} />
        <h3>{title}</h3>
        {count ? <span className="count">{count}</span> : null}
      </button>
      {actions ? <div className="section-actions">{actions}</div> : null}
    </header>
    <div className="section-body" id={`section-body-${id}`} ref={body} hidden={!open}>
      <FilterProvider value={titleHit ? '' : query}>{children}</FilterProvider>
    </div>
  </section>
}

/** A problem box with an icon, the message and its buttons. */
export function Notice({ tone = 'warn', children, actions }: { tone?: 'warn' | 'bad'; children: ReactNode; actions?: ReactNode }) {
  return <div className={tone === 'bad' ? 'notice bad' : 'notice'} role={tone === 'bad' ? 'alert' : 'status'}>
    <Icon name="circleAlert" />
    <div className="notice-body"><div>{children}</div>{actions ? <div className="actions">{actions}</div> : null}</div>
  </div>
}

export interface MenuEntry { label: string; icon?: IconName; onSelect?: () => void; active?: boolean; danger?: boolean; disabled?: boolean; separator?: boolean }

/** A button that opens a small list of choices. Escape or a click outside closes it. */
export function Menu({ button, label, items, align = 'right' }: { button: ReactNode; label: string; items: MenuEntry[]; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const ref = useDismiss(open, close)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => { if (open) list.current?.querySelector<HTMLButtonElement>('.menu-item:not(:disabled)')?.focus() }, [open])
  const move = (event: React.KeyboardEvent) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>('.menu-item:not(:disabled)') ?? [])]
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    buttons[next]?.focus()
  }
  return <div className="menu-wrap" ref={ref}>
    <button type="button" className="btn btn-secondary menu-button" aria-haspopup="menu" aria-expanded={open} aria-label={label} onClick={() => setOpen(value => !value)}>{button}</button>
    {open ? <div className={align === 'left' ? 'menu left' : 'menu'} role="menu" aria-label={label} ref={list} onKeyDown={move}>
      {items.map((item, index) => item.separator ? <div key={`sep-${index}`} className="menu-sep" role="separator" />
        : <button key={item.label + index} type="button" role="menuitem" disabled={item.disabled}
          className={['menu-item', item.active && 'active', item.danger && 'danger'].filter(Boolean).join(' ')}
          onClick={() => { setOpen(false); item.onSelect?.() }}>
          {item.icon ? <Icon name={item.icon} /> : null}<span>{item.label}</span>{item.active ? <Icon name="check" /> : null}
        </button>)}
    </div> : null}
  </div>
}

/** Status dot with words. Tone: ok, warn, bad, idle. */
export function StatusLine({ tone, children }: { tone: 'ok' | 'warn' | 'bad' | 'idle'; children: ReactNode }) {
  return <p className={`status status-${tone}`}><span className="dot" aria-hidden="true" />{children}</p>
}

/** Closes a popover or menu on outside click and Escape. */
export function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => { if (ref.current && !ref.current.contains(event.target as Node)) close() }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open, close])
  return ref
}

/** A slim search pill for Find. */
export function SearchField({ value, onChange, label = 'Find a setting', placeholder = 'Find' }: { value: string; onChange: (value: string) => void; label?: string; placeholder?: string }) {
  return <label className="search">
    <Icon name="search" size={15} />
    <input type="search" aria-label={label} placeholder={placeholder} value={value} onChange={e => onChange(e.target.value)}
      onKeyDown={e => { if (e.key === 'Escape' && value) { e.stopPropagation(); onChange('') } }} />
    {value ? <button type="button" className="search-clear" aria-label="Clear" onClick={() => onChange('')}><Icon name="x" size={14} /></button> : null}
  </label>
}

/** Reads a file the user picked. */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise(resolve => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.onchange = () => resolve(input.files?.[0] ?? null)
    input.oncancel = () => resolve(null)
    input.click()
  })
}
