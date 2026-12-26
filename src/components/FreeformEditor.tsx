import { useEffect, useRef, useState } from 'react'
import type { ClipboardEvent, DragEvent, ReactNode } from 'react'
import { FONT_STACKS } from '../types'
import { sanitizeSignatureHtml } from '../lib/freeform'
import { Button, Icon } from './ui'
import './freeform.css'

const SIZES = [10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 32]
const FONTS = Object.values(FONT_STACKS)
const STYLES = [
  { name: 'bold', label: 'Bold', mark: <b>B</b> },
  { name: 'italic', label: 'Italic', mark: <i style={{ fontFamily: 'Georgia, serif' }}>I</i> },
  { name: 'underline', label: 'Underline', mark: <u>U</u> },
] as const
const ALIGN = [
  { name: 'justifyLeft', label: 'Align left', icon: <Icon name="alignLeft" /> },
  { name: 'justifyCenter', label: 'Align center', icon: <Icon name="alignCenter" /> },
  { name: 'justifyRight', label: 'Align right', icon: <svg className="icon" width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true"><path d="M21 12H9m12 6H7M21 6H3" /></svg> },
] as const

/** A format button that keeps the text selection in the signature. */
function Tool({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return <button type="button" className="btn btn-quiet btn-icon btn-small freeform-tool" aria-label={label} title={label} onMouseDown={e => e.preventDefault()} onClick={onClick}>{children}</button>
}

export default function FreeformEditor({ html, onChange }: { html: string; onChange: (html: string) => void }) {
  const editor = useRef<HTMLDivElement>(null)
  const range = useRef<Range | null>(null)
  const emitted = useRef<string | null>(null)
  const dragged = useRef<HTMLImageElement | null>(null)
  const draggedText = useRef<Range | null>(null)
  const picture = useRef<HTMLImageElement | null>(null)
  const [selected, setSelected] = useState(false)
  const [width, setWidth] = useState(80)
  const [color, setColor] = useState('#111111')
  const typingSize = useRef(13)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    if (editor.current && html !== emitted.current) {
      editor.current.innerHTML = sanitizeSignatureHtml(html)
      emitted.current = html
      range.current = null
      picture.current = null
      setSelected(false)
    }
  }, [html])

  function remember() {
    const selection = window.getSelection()
    if (selection?.rangeCount && editor.current?.contains(selection.anchorNode) && editor.current.contains(selection.focusNode)) {
      range.current = selection.getRangeAt(0).cloneRange()
    }
  }
  function restore() {
    editor.current?.focus()
    const selection = window.getSelection()
    if (range.current && selection && editor.current?.contains(range.current.commonAncestorContainer)) {
      selection.removeAllRanges(); selection.addRange(range.current)
    }
  }
  function publish() {
    const root = editor.current
    if (!root) return
    root.querySelectorAll('font[size="7"]').forEach(node => {
      node.removeAttribute('size'); (node as HTMLElement).style.fontSize = `${typingSize.current}px`
    })
    const next = sanitizeSignatureHtml(root.innerHTML)
    emitted.current = next
    onChange(next)
    remember()
  }
  function command(name: string, value?: string) {
    restore()
    document.execCommand('styleWithCSS', false, 'true')
    document.execCommand(name, false, value)
    publish()
  }
  function textSize(value: number) {
    typingSize.current = value
    restore()
    document.execCommand('styleWithCSS', false, 'false')
    document.execCommand('fontSize', false, '7')
    editor.current?.querySelectorAll('font[size="7"]').forEach(node => {
      node.removeAttribute('size'); (node as HTMLElement).style.fontSize = `${value}px`
    })
    publish()
  }
  function insert(event: ClipboardEvent<HTMLDivElement> | DragEvent<HTMLDivElement>) {
    event.preventDefault()
    const transfer = 'clipboardData' in event ? event.clipboardData : event.dataTransfer
    if (transfer.files.length) { setNotice('Pictures cannot be pasted here. Add them in the fields, then Rebuild from fields.'); return }
    restore()
    const rich = transfer.getData('text/html')
    if (rich) document.execCommand('insertHTML', false, sanitizeSignatureHtml(rich))
    else document.execCommand('insertText', false, transfer.getData('text/plain'))
    setNotice('')
    publish()
  }
  function drop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    const position = document.caretRangeFromPoint?.(event.clientX, event.clientY)
    if (position && editor.current?.contains(position.startContainer)) range.current = position
    const image = dragged.current
    const text = draggedText.current
    dragged.current = null
    draggedText.current = null
    if (image && editor.current?.contains(image) && range.current) {
      restore()
      range.current.insertNode(image)
      range.current.setStartAfter(image); range.current.collapse(true)
      publish()
    } else if (text && !event.altKey && !event.dataTransfer.files.length) {
      // Text dragged from inside the editor moves. Option keeps the original, as in other Mac apps.
      if (!position || !editor.current?.contains(position.startContainer) || text.isPointInRange(position.startContainer, position.startOffset)) return
      range.current = text
      restore()
      document.execCommand('delete')
      range.current = position
      insert(event)
    } else insert(event)
  }
  function dragStart(event: DragEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLImageElement) {
      dragged.current = event.target
      event.dataTransfer.setData('text/html', sanitizeSignatureHtml(event.target.outerHTML))
      event.dataTransfer.effectAllowed = 'move'
      return
    }
    const selection = window.getSelection()
    const text = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : null
    if (text && editor.current?.contains(text.commonAncestorContainer) && text.intersectsNode(event.target as Node)) draggedText.current = text.cloneRange()
  }
  function resize(value: number) {
    const image = picture.current
    if (!image || !editor.current?.contains(image)) return
    const next = Math.max(24, Math.min(400, value || 80))
    image.width = next
    image.removeAttribute('height')
    image.style.width = `${next}px`
    image.style.height = 'auto'
    setWidth(next)
    publish()
  }
  function removePicture() {
    picture.current?.remove()
    picture.current = null
    setSelected(false)
    publish()
  }

  return <div className="freeform">
    <div className="freeform-toolbar" role="toolbar" aria-label="Signature formatting">
      <div className="freeform-group">
        {STYLES.map(style => <Tool key={style.name} label={style.label} onClick={() => command(style.name)}>{style.mark}</Tool>)}
      </div>
      {/* Both menus go back to their name after each pick. A menu sends nothing when its current choice is picked again. */}
      <span className="select freeform-font">
        <select aria-label="Selection font" title="Font" value="" onChange={e => command('fontName', e.target.value)}>
          <option value="" disabled>Font</option>
          {FONTS.map(font => <option key={font.stack} value={font.stack}>{font.label}</option>)}
        </select>
        <Icon name="chevronDown" size={14} />
      </span>
      <span className="select freeform-size">
        <select aria-label="Selection text size" title="Text size" value="" onChange={e => textSize(Number(e.target.value))}>
          <option value="" disabled>Size</option>
          {SIZES.map(value => <option key={value} value={value}>{value}px</option>)}
        </select>
        <Icon name="chevronDown" size={14} />
      </span>
      <label className="swatch freeform-color" title="Text color" style={{ background: color }}>
        <input aria-label="Selection text color" type="color" value={color} onChange={e => { setColor(e.target.value); command('foreColor', e.target.value) }} />
      </label>
      <div className="freeform-group">
        {ALIGN.map(align => <Tool key={align.name} label={align.label} onClick={() => command(align.name)}>{align.icon}</Tool>)}
      </div>
    </div>
    <div ref={editor} className="freeform-document" contentEditable suppressContentEditableWarning role="textbox" aria-label="Freeform signature editor" aria-multiline="true" spellCheck onInput={publish} onKeyUp={remember} onMouseUp={remember} onBlur={remember} onPaste={insert} onDrop={drop} onDragOver={e => e.preventDefault()} onDragEnd={() => { dragged.current = null; draggedText.current = null }} onDragStart={dragStart} onClick={e => {
      if ((e.target as HTMLElement).closest('a')) e.preventDefault()
      const image = e.target instanceof HTMLImageElement ? e.target : null
      picture.current = image
      setSelected(!!image)
      if (image) setWidth(Math.round(image.getBoundingClientRect().width))
    }} />
    {selected ? <div className="freeform-picture" role="group" aria-label="Selected picture">
      <label className="freeform-width">Picture width<input aria-label="Picture width" type="range" min="24" max="400" value={width} onChange={e => resize(Number(e.target.value))} /></label>
      <output>{width}px</output>
      <Button kind="quiet" small icon="trash2" onClick={removePicture}>Remove picture</Button>
    </div> : null}
    {notice ? <p className="freeform-notice" role="status">{notice}</p> : null}
  </div>
}
