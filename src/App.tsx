import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { SigfreeProvider, useSigfree } from './state/store'
import type { Page } from './state/store'
import { Button, Icon, IconButton } from './components/ui'
import { LOGO_PATH } from './lib/logoPath'
import EditPage from './pages/EditPage'

// Install and Settings load when first opened, so the editor starts fast.
const InstallPage = lazy(() => import('./pages/InstallPage'))
const SettingsPage = lazy(() => import('./pages/SettingsPage'))

function warmPage(page: Page) {
  if (page === 'settings') void import('./pages/SettingsPage').catch(() => {})
  if (page === 'install') void import('./pages/InstallPage').catch(() => {})
}

const NAV: { page: Page; label: string }[] = [
  { page: 'edit', label: 'Edit' },
  { page: 'install', label: 'Install' },
  { page: 'settings', label: 'Settings' },
]

const TITLES: Record<Page, string> = { edit: 'Edit', install: 'Install', settings: 'Settings' }

export function Logo() {
  return <svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="14" fill="#131416" /><path d={LOGO_PATH} fill="none" stroke="#52a2c4" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
}

/** Places with typed text to undo. Sliders, color pickers and menus have none of their own. */
const TYPING = 'input:not([type="range"], [type="color"], [type="checkbox"], [type="radio"], [type="button"], [type="file"]), textarea, [contenteditable="true"], [contenteditable=""]'
const within = (target: EventTarget | null, places: string) => target instanceof HTMLElement && Boolean(target.closest(places))

function Shell() {
  const { route, toasts, dismiss, confirmState, offline, undo, redo } = useSigfree()
  useEffect(() => { document.title = `${TITLES[route.page]} | SigFree` }, [route.page])
  // Command Z and Command Shift Z, except while typing, where the field's own undo works.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || within(event.target, TYPING)) return
      // Undo only covers signatures. After a slider, color or menu on another page it would change one out of sight.
      if (route.page !== 'edit' && within(event.target, 'input, select')) return
      const key = event.key.toLowerCase()
      if (key === 'z' && !event.shiftKey) { event.preventDefault(); undo() }
      else if ((key === 'z' && event.shiftKey) || key === 'y') { event.preventDefault(); redo() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [undo, redo, route.page])
  useEffect(() => { if (!route.section) window.scrollTo({ top: 0 }) }, [route.page, route.section])

  return <div className="app">
    <header className="topbar">
      <a className="brand" href="#edit" aria-label="SigFree"><Logo /><span>SigFree</span></a>
      <nav className="nav" aria-label="Pages">
        {NAV.map(item => <a key={item.page} href={`#${item.page}`} onPointerEnter={() => warmPage(item.page)} onFocus={() => warmPage(item.page)} onPointerDown={() => warmPage(item.page)} aria-current={route.page === item.page ? 'page' : undefined}>
          <span>{item.label}</span>
        </a>)}
      </nav>
    </header>
    {offline ? <div className="offline" role="status"><Icon name="circleAlert" /><span>{offline}</span></div> : null}
    <main className="main" id="main">
      {route.page === 'edit' ? <EditPage /> : <Suspense fallback={<div className="loading" aria-busy="true" />}>
        {route.page === 'install' ? <InstallPage /> : <SettingsPage />}
      </Suspense>}
    </main>
    <div className="toasts" aria-live="polite">
      {toasts.map(toast => <div key={toast.id} className={toast.tone === 'error' ? 'toast error' : 'toast'} role={toast.tone === 'error' ? 'alert' : 'status'}>
        <p>{toast.text}</p>
        {toast.action ? <Button small kind="secondary" onClick={() => { toast.action?.run(); dismiss(toast.id) }}>{toast.action.label}</Button> : null}
        <IconButton icon="x" label="Close message" onClick={() => dismiss(toast.id)} />
      </div>)}
    </div>
    {confirmState ? <ConfirmDialog /> : null}
    <PromptDialog />
  </div>
}

function Modal({ title, description, alert, onDismiss, children }: { title: string; description?: string; alert?: boolean; onDismiss: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return <dialog ref={ref} className="dialog" role={alert ? 'alertdialog' : undefined} aria-labelledby={title} aria-describedby={description}
    closedby="any" onCancel={event => { event.preventDefault(); onDismiss() }} onClose={event => { if (!event.currentTarget.open) onDismiss() }} onClick={event => {
      if (event.target !== event.currentTarget || 'closedBy' in HTMLDialogElement.prototype) return
      const rect = event.currentTarget.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onDismiss()
    }}>{children}</dialog>
}

function ConfirmDialog() {
  const { confirmState } = useSigfree()
  if (!confirmState) return null
  return <Modal title="dialog-title" description={confirmState.body ? 'dialog-body' : undefined} alert onDismiss={() => confirmState.answer(false)}>
    <h2 id="dialog-title">{confirmState.title}</h2>
    {confirmState.body ? <p id="dialog-body">{confirmState.body}</p> : null}
    <div className="actions">
      <Button kind="quiet" autoFocus={confirmState.danger} onClick={() => confirmState.answer(false)}>{confirmState.cancel ?? 'Cancel'}</Button>
      <Button kind={confirmState.danger ? 'danger' : 'primary'} autoFocus={!confirmState.danger} onClick={() => confirmState.answer(true)}>{confirmState.confirm}</Button>
    </div>
  </Modal>
}

function PromptDialog() {
  const { promptState } = useSigfree()
  return promptState ? <PromptBox key={promptState.title + promptState.value} /> : null
}

function PromptBox() {
  const { promptState } = useSigfree()
  const [value, setValue] = useState(promptState?.value ?? '')
  if (!promptState) return null
  const done = () => { if (value.trim()) promptState.answer(value.trim()) }
  return <Modal title="prompt-title" onDismiss={() => promptState.answer(null)}>
    <form onSubmit={e => { e.preventDefault(); done() }}>
      <h2 id="prompt-title">{promptState.title}</h2>
      <label className="row">
        <span className="row-label">{promptState.label}</span>
        <input className="field" autoFocus value={value} placeholder={promptState.placeholder} maxLength={promptState.maxLength ?? 60} onChange={e => setValue(e.target.value)} />
      </label>
      <div className="actions">
        <Button kind="quiet" onClick={() => promptState.answer(null)}>Cancel</Button>
        <Button kind="primary" type="submit" disabled={!value.trim()}>{promptState.confirm}</Button>
      </div>
    </form>
  </Modal>
}

export default function App() {
  return <SigfreeProvider><Shell /></SigfreeProvider>
}
