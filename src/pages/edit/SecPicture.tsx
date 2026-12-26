import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Button, Icon, IconButton, ResetButton, StatusLine, matches, useFilter } from '../../components/ui'
import { useSigfree } from '../../state/store'
import { formatBytes } from '../../lib/output'
import { PICTURE_ACCEPT, httpsLink, pictureFrom, useStorageTask } from './secShared'
import './sections.css'

const hasFiles = (event: React.DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files')

/**
 * One picture of the signature. Empty, it is a drop zone with Choose picture and Paste link.
 * Filled, it shows the picture small with its real size. Drop a file on it, or paste one while it has focus.
 */
export default function SecPicture({ label, value, onChange, fallback = '', onReset, part, keywords, hint, wide, shownWidth }: {
  /** Names the picture for screen readers and Find, like "Photo". */
  label: string
  value: string
  onChange: (url: string) => void
  /** The value Reset puts back. When it is empty, Remove already does the same job. */
  fallback?: string
  onReset?: () => void
  part?: string
  keywords?: string
  hint?: string
  /** Wide pictures (the banner) get a wider preview. */
  wide?: boolean
  /** How wide the signature shows it, when that is more than a photo. The upload keeps twice this. */
  shownWidth?: number
}) {
  const { uploadPicture, sizes, checks, settings, pictureProblems, fixPictures, notify } = useSigfree()
  const query = useFilter()
  const task = useStorageTask()
  const fix = useStorageTask()
  const input = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)
  const [focused, setFocused] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)
  const [link, setLink] = useState('')
  const [linkError, setLinkError] = useState('')
  const [broken, setBroken] = useState('')

  const upload = (file: File | null | undefined) => {
    if (!file) return
    setLinkOpen(false)
    void task.run(async () => { onChange(await uploadPicture(file, shownWidth)) })
  }

  // Paste works while the box or one of its buttons has focus. A paste outside text fields goes to the page, so listen there.
  const onPagePaste = useEffectEvent((event: ClipboardEvent) => {
    const target = event.target as HTMLElement | null
    if (target && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable)) return
    const file = pictureFrom(event.clipboardData)
    if (file) { event.preventDefault(); upload(file); return }
    const url = httpsLink(event.clipboardData?.getData('text/plain') ?? '')
    if (url) { event.preventDefault(); task.clear(); onChange(url) }
  })
  useEffect(() => {
    if (!focused) return
    const listen = (event: ClipboardEvent) => onPagePaste(event)
    document.addEventListener('paste', listen)
    return () => document.removeEventListener('paste', listen)
  }, [focused])

  if (!matches(query, label, keywords)) return null

  const choose = () => input.current?.click()
  const closeLink = () => { setLinkOpen(false); setLink(''); setLinkError('') }
  const addLink = () => {
    const url = httpsLink(link)
    if (!url) { setLinkError('Use a picture link that starts with https://'); return }
    task.clear(); onChange(url); closeLink()
  }
  const remove = () => { task.clear(); fix.clear(); onChange('') }

  const check = value ? checks[value] : undefined
  const size = value ? sizes[value] ?? (check?.width ? { w: check.width, h: check.height } : null) : null
  // A failed check measured an error page, not the picture, so its size means nothing.
  const bytes = check?.ok ? check.bytes : 0
  const facts = [size ? `${size.w} × ${size.h} px` : '', bytes ? formatBytes(bytes) : ''].filter(Boolean).join(' · ')
  const problem = value ? pictureProblems.find(item => item.url === value) : undefined
  const large = bytes > settings.largePictureKb * 1024
  const resettable = Boolean(onReset && fallback && value !== fallback)

  const fixNow = () => void fix.run(async () => {
    const result = await fixPictures()
    const done = result.repaired + result.uploaded
    if (!done) throw new Error('This picture could not be fixed. Choose it again or paste a new link.')
    notify(done === 1 ? 'Fixed 1 picture.' : `Fixed ${done} pictures.`)
  })

  const linkForm = <form className="sec-link" onSubmit={event => { event.preventDefault(); addLink() }}>
    <input className="field" type="url" inputMode="url" autoFocus value={link} placeholder="https://" aria-label={`${label} picture link`} spellCheck={false}
      onChange={event => { setLink(event.target.value); setLinkError('') }}
      onPaste={event => { const file = pictureFrom(event.clipboardData); if (file) { event.preventDefault(); upload(file) } }}
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); closeLink() } }} />
    <Button small kind="primary" type="submit">Add</Button>
    <IconButton icon="x" label="Cancel" onClick={closeLink} />
  </form>

  const empty = !value
  return <div className={['row', 'sec-pic', wide && 'sec-pic-wide'].filter(Boolean).join(' ')} data-part={part}>
    <div ref={box} role="group" aria-label={label} aria-busy={task.busy || undefined} tabIndex={0}
      className={['sec-drop', empty && 'is-empty', dragging && 'is-dragging'].filter(Boolean).join(' ')}
      onFocus={() => setFocused(true)}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false) }}
      onClick={event => { if (empty && !linkOpen && !(event.target as HTMLElement).closest('button, input, form, a')) choose() }}
      onKeyDown={event => { if (empty && !linkOpen && event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); choose() } }}
      onDragEnter={event => { if (hasFiles(event)) { event.preventDefault(); setDragging(true) } }}
      onDragOver={event => { if (hasFiles(event)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; if (!dragging) setDragging(true) } }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}
      onDrop={event => { event.preventDefault(); setDragging(false); upload(pictureFrom(event.dataTransfer)) }}>
      {empty ? <>
        <Icon name="imagePlus" size={22} />
        {linkOpen ? linkForm : <div className="sec-pic-actions">
          <Button small icon="upload" busy={task.busy} onClick={choose}>Choose picture</Button>
          <Button small kind="quiet" icon="link" onClick={() => setLinkOpen(true)}>Paste link</Button>
        </div>}
      </> : <>
        <span className="sec-thumb-pic">
          {broken === value ? <Icon name="imageOff" size={20} label="Picture does not load" />
            : <img src={value} alt="" onError={() => setBroken(value)} onLoad={() => { if (broken === value) setBroken('') }} />}
        </span>
        <div className="sec-pic-side">
          {facts ? <span className="sec-pic-facts">{facts}</span> : null}
          {linkOpen ? linkForm : <div className="sec-pic-actions">
            <Button small busy={task.busy} onClick={choose}>Replace</Button>
            <Button small kind="quiet" icon="link" onClick={() => setLinkOpen(true)}>Paste link</Button>
            <IconButton icon="trash2" label={`Remove ${label.toLowerCase()}`} onClick={remove} />
            {resettable ? <ResetButton show onReset={() => { task.clear(); onReset?.() }} label={`${label} picture`} /> : null}
          </div>}
        </div>
      </>}
      <input ref={input} type="file" accept={PICTURE_ACCEPT} hidden aria-label={`${label} file`} tabIndex={-1}
        onChange={event => { upload(event.target.files?.[0]); event.target.value = '' }} />
    </div>
    {hint && empty ? <p className="sec-hint">{hint}</p> : null}
    {linkError ? <p className="row-error" role="alert">{linkError}</p> : null}
    {task.error ? <div className="sec-problem">
      <p className="row-error" role="alert">{task.error}</p>
      {task.needsSetup ? <Button small kind="primary" busy={task.settingUp} onClick={() => void task.setUp()}>Set up</Button> : null}
    </div> : null}
    {!task.error && problem ? <div className="sec-problem">
      <p className="row-error" role="alert">{fix.error || problem.error}</p>
      {fix.needsSetup ? <Button small kind="primary" busy={fix.settingUp} onClick={() => void fix.setUp()}>Set up</Button>
        : <Button small busy={fix.busy} icon="wand" onClick={fixNow}>Fix</Button>}
    </div> : null}
    {!task.error && !problem && large ? <StatusLine tone="warn">Large picture: emails open slower.</StatusLine> : null}
  </div>
}
