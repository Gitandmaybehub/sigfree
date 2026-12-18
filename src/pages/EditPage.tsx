import { nextFrameResize } from '../lib/resize'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSigfree } from '../state/store'
import { Button, FilterProvider, Icon, IconButton, Menu, Notice, SearchField, Segmented, Toggle } from '../components/ui'
import type { MenuEntry } from '../components/ui'
import Paper from '../components/Paper'
import FreeformEditor from '../components/FreeformEditor'
import { errorText } from '../lib/api'
import { fixMessage } from '../lib/output'
import type { Profile } from '../lib/storage'
import type { SignaturePart } from '../types'
import { EditUiContext, MORE_IDS, PART_SECTION, SECTIONS } from './edit/editUi'
import type { EditUi, SectionId } from './edit/editUi'
import EditSections from './edit/Sections'
import './edit/edit.css'

/* The editor. 1100px and wider: controls on the left, the signature on the right, stuck in view.
   Narrower: one column, signature first. Phones shrink the signature to fit the screen. */

type OpenState = Partial<Record<SectionId, boolean>>

const OPEN_KEY = 'sigfree.edit-open.v1'
const DEFAULT_OPEN: OpenState = { name: true }
const IDS = new Set<string>(SECTIONS.map(section => section.id))
const isSection = (id: string): id is SectionId => IDS.has(id)
const DEVICES = [
  { value: 'desktop', label: 'Computer', icon: 'monitor' },
  { value: 'phone', label: 'Phone', icon: 'smartphone' },
] as const
const SHADES = [
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
] as const
const FLASH_MS = 1400
const WIDE = '(min-width: 1100px)'
const PHONE = '(max-width: 640px)'

function readOpen(): OpenState {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(OPEN_KEY) || 'null')
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const open: OpenState = {}
      for (const [id, value] of Object.entries(raw)) if (isSection(id) && typeof value === 'boolean') open[id] = value
      return open
    }
  } catch { /* Private windows can block storage. The defaults are used. */ }
  return { ...DEFAULT_OPEN }
}

function saveOpen(open: OpenState): void {
  try { localStorage.setItem(OPEN_KEY, JSON.stringify(open)) } catch { /* Remembered again once storage works. */ }
}

/** The part of the window the controls show in: under the top bar and anything stuck under it. */
function visibleArea(stuck: HTMLElement | null): { top: number; bottom: number } {
  const bar = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 56
  // A stuck preview sits at its sticky top once the page scrolls, so count its full height from there.
  const top = (stuck ? Math.max(bar, (parseFloat(getComputedStyle(stuck).top) || 0) + stuck.offsetHeight) : bar) + 12
  const bottom = window.innerHeight - 12
  return { top, bottom }
}

export default function EditPage() {
  const {
    workspace, profile, setActive, addProfile, renameProfile, deleteProfile, resetProfile, setFreeform,
    undo, redo, canUndo, canRedo, htmlFor, settings, setSettings,
    status, offline, iconProblem, retryIcons, setupStorage, pictureProblems, fixPictures, saveError,
    route, notify, confirm, prompt,
  } = useSigfree()
  const free = profile.freeform.enabled
  const [query, setQuery] = useState('')
  const find = query.trim()
  const [open, setOpenState] = useState<OpenState>(readOpen)
  // "More" starts open only when one of its sections was left open last time.
  const [showMore, setShowMore] = useState(() => Object.entries(open).some(([id, value]) => value && MORE_IDS.has(id as SectionId)))
  const [jump, setJump] = useState<{ id: SectionId; part: string; smooth: boolean } | null>(null)
  const [noMatch, setNoMatch] = useState(false)
  const [busy, setBusy] = useState<'' | 'storage' | 'fix'>('')
  const [setupError, setSetupError] = useState('')
  const sideRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<HTMLDivElement>(null)
  const sectionsRef = useRef<HTMLDivElement>(null)
  const flashTimer = useRef(0)
  const firstRoute = useRef(true)
  const lastJump = useRef<{ id: SectionId; part: string; at: number } | null>(null)

  /* ---------- Sections ---------- */

  useEffect(() => saveOpen(open), [open])
  const setOpen = useCallback((id: SectionId, value: boolean) => setOpenState(old => Boolean(old[id]) === value ? old : { ...old, [id]: value }), [])
  const ui = useMemo<EditUi>(() => ({ isOpen: id => Boolean(open[id]), setOpen, showMore, setShowMore }), [open, setOpen, showMore])

  /** Opens one section (the others stay as they are) and brings it into view. */
  const jumpTo = useCallback((id: SectionId, part = '', smooth = true) => {
    setOpenState(old => old[id] ? old : { ...old, [id]: true })
    if (MORE_IDS.has(id)) setShowMore(true)
    setJump({ id, part, smooth })
  }, [])

  const reveal = useCallback((section: HTMLElement, row: HTMLElement | undefined, smooth: boolean) => {
    // In one column the signature stays stuck above the controls, so it covers the top of the window.
    const stuck = window.matchMedia(WIDE).matches ? null
      : [viewRef.current, sideRef.current].find(element => element && getComputedStyle(element).position === 'sticky') ?? null
    const area = visibleArea(stuck)
    const head = section.getBoundingClientRect()
    const box = (row ?? section.querySelector('.section-head') ?? section).getBoundingClientRect()
    if (box.top >= area.top && box.bottom <= area.bottom) return
    let shift = head.top - area.top
    // A tall section: bring the row up too, without pushing it past the top.
    if (row && box.bottom - shift > area.bottom) shift += Math.max(0, Math.min(box.bottom - shift - area.bottom + 16, box.top - shift - area.top))
    const motion = settings.motion === 'on' || (settings.motion === 'system' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    window.scrollTo({ top: Math.max(0, window.scrollY + shift), behavior: smooth && motion ? 'smooth' : 'auto' })
  }, [settings.motion])

  const flash = useCallback((rows: HTMLElement[]) => {
    window.clearTimeout(flashTimer.current)
    sectionsRef.current?.querySelectorAll('.flash').forEach(element => element.classList.remove('flash'))
    for (const element of rows) {
      void element.offsetWidth // Starts the flash again when the same row is picked twice in a row.
      element.classList.add('flash')
    }
    flashTimer.current = window.setTimeout(() => rows.forEach(element => element.classList.remove('flash')), FLASH_MS)
  }, [])
  useEffect(() => () => window.clearTimeout(flashTimer.current), [])

  // Runs a frame later, once the section has opened and the app's own scroll to the top is done.
  useEffect(() => {
    if (!jump) return
    const frame = window.requestAnimationFrame(() => {
      setJump(null)
      const section = sectionsRef.current?.querySelector<HTMLElement>(`[data-section="${jump.id}"]`)
      if (!section || section.hidden) return
      const rows = jump.part ? [...section.querySelectorAll<HTMLElement>(`[data-part="${jump.part}"]`)] : []
      reveal(section, rows[0], jump.smooth)
      if (rows.length) flash(rows)
      lastJump.current = { id: jump.id, part: jump.part, at: Date.now() }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [jump, reveal, flash])

  // A link like #edit/photo opens that section, on load and whenever the link changes.
  useEffect(() => {
    const smooth = !firstRoute.current
    firstRoute.current = false
    if (route.page !== 'edit' || !isSection(route.section)) return
    // A link to a section clears Find, so Find never hides the section it opens.
    // oxlint-disable-next-line react/set-state-in-effect -- the address bar is outside React; this follows it.
    setQuery('')
    jumpTo(route.section, '', smooth)
  }, [route, jumpTo])

  const openPart = useCallback((part: SignaturePart) => {
    const id = PART_SECTION[part]
    if (find) {
      // Find hides rows. When it hides the rows of this part, clear it so the click always lands.
      const section = sectionsRef.current?.querySelector<HTMLElement>(`[data-section="${id}"]`)
      if (!section || section.hidden || !section.querySelector(`[data-part="${part}"]`)) setQuery('')
    }
    jumpTo(id, part)
  }, [find, jumpTo])

  // Each section hides itself when Find matches nothing in it. When every one is hidden, one line says so.
  useLayoutEffect(() => {
    const root = sectionsRef.current
    if (!find || !root) return
    const check = () => setNoMatch(!root.querySelector('section[data-section]:not([hidden])'))
    check()
    const observer = new MutationObserver(check)
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] })
    const frame = window.requestAnimationFrame(check)
    return () => { observer.disconnect(); window.cancelAnimationFrame(frame) }
  }, [find, free])
  const nothingFound = !free && Boolean(find) && noMatch

  /* ---------- Preview ---------- */

  const html = useMemo(() => free ? '' : htmlFor(profile, { marks: true }), [free, htmlFor, profile])

  // On phone-size screens the signature shrinks to fit, the way phone mail apps show a wide email.
  const fitPreview = useCallback(() => {
    const view = viewRef.current
    const inner = view?.querySelector<HTMLElement>('.paper-inner')
    if (!view || !inner?.parentElement) return
    if (!window.matchMedia(PHONE).matches) { view.style.removeProperty('--edit-zoom'); return }
    view.style.setProperty('--edit-zoom', '1')
    const scale = Math.floor(Math.min(1, inner.parentElement.clientWidth / Math.max(1, inner.scrollWidth)) * 100) / 100
    view.style.setProperty('--edit-zoom', String(Math.max(0.5, scale)))
  }, [])
  useLayoutEffect(() => { if (!free) fitPreview() }, [free, html, settings.previewDevice, fitPreview])
  useEffect(() => {
    const view = viewRef.current
    if (free || !view) return
    let width = view.clientWidth
    const observer = nextFrameResize(() => { if (view.clientWidth !== width) { width = view.clientWidth; fitPreview() } })
    observer.observe(view)
    return () => observer.disconnect()
  }, [free, fitPreview])

  /* ---------- Signatures ---------- */

  const focusMenu = () => window.requestAnimationFrame(() => document.querySelector<HTMLElement>('.edit-bar .menu-button')?.focus())
  const fieldHtml = (item: Profile) => htmlFor({ ...item, freeform: { html: '', enabled: false } })

  const addNew = async () => {
    const name = await prompt({ title: 'New signature', label: 'Name', confirm: 'Add' })
    focusMenu()
    if (name) addProfile(name)
  }
  const duplicate = async () => {
    const name = await prompt({ title: 'Duplicate signature', label: 'Name', value: `${profile.label} copy`, confirm: 'Duplicate' })
    focusMenu()
    if (name) addProfile(name, profile.id)
  }
  const rename = async () => {
    const name = await prompt({ title: 'Rename signature', label: 'Name', value: profile.label, confirm: 'Rename' })
    focusMenu()
    if (name && name !== profile.label) renameProfile(profile.id, name)
  }
  const startOver = async () => {
    const yes = await confirm({ title: `Start over with "${profile.label}"?`, body: 'Its look and details go back to how they started.', confirm: 'Start over', danger: true })
    focusMenu()
    if (!yes) return
    resetProfile(profile.id)
    notify(`"${profile.label}" started over.`, 'info', { label: 'Undo', run: undo })
  }
  const remove = async () => {
    const yes = await confirm({ title: `Delete "${profile.label}"?`, confirm: 'Delete', danger: true })
    focusMenu()
    if (!yes) return
    deleteProfile(profile.id)
    notify(`Deleted "${profile.label}".`, 'info', { label: 'Undo', run: undo })
  }

  const menu: MenuEntry[] = [
    ...workspace.profiles.map(item => ({ label: item.label, active: item.id === profile.id, onSelect: () => setActive(item.id) })),
    { label: '', separator: true },
    { label: 'New signature', icon: 'plus', onSelect: addNew },
    { label: 'Duplicate', icon: 'copy', onSelect: duplicate },
    { label: 'Rename', icon: 'pencilLine', onSelect: rename },
    { label: 'Start over', icon: 'rotateCcw', onSelect: startOver },
    { label: '', separator: true },
    { label: 'Delete', icon: 'trash2', danger: true, disabled: workspace.profiles.length < 2, onSelect: remove },
  ]

  /* ---------- Edit freely ---------- */

  // The first time, the free version starts as a copy of the field version.
  const startFree = () => setFreeform({ html: profile.freeform.html || fieldHtml(profile), enabled: true })
  // The free version stays saved, so switching back keeps every edit.
  const showFields = () => setFreeform({ html: profile.freeform.html, enabled: false })
  const rebuild = async () => {
    const yes = await confirm({ title: 'Rebuild from fields?', body: 'Your free edits are replaced by the version from the fields.', confirm: 'Rebuild', danger: true })
    if (!yes) return
    setFreeform({ html: fieldHtml(profile), enabled: true })
    notify('Rebuilt from fields.', 'info', { label: 'Undo', run: undo })
  }

  /* ---------- Problems ---------- */

  const storageProblem = status?.storage.ok === false || iconProblem === 'storage'
  const problems = pictureProblems.filter(item => item.profiles.includes(profile.id))
  // While SigFree is not answering, the banner at the top already says so.
  const iconError = iconProblem && iconProblem !== 'storage' && !offline ? iconProblem : ''

  // Notices that appear right after a jump (the status arrives a moment after the page opens) push the
  // section down, so it is brought back into view.
  const noticeKey = [saveError, storageProblem, problems.length, iconError].join('|')
  useLayoutEffect(() => {
    const last = lastJump.current
    if (!last || Date.now() - last.at > 2500) return
    const section = sectionsRef.current?.querySelector<HTMLElement>(`[data-section="${last.id}"]`)
    if (section && !section.hidden) reveal(section, last.part ? section.querySelector<HTMLElement>(`[data-part="${last.part}"]`) ?? undefined : undefined, false)
  }, [noticeKey, reveal])

  const setUp = async () => {
    setBusy('storage'); setSetupError('')
    try { await setupStorage(); notify('Picture storage is ready.') } catch (error) { setSetupError(errorText(error)) } finally { setBusy('') }
  }
  const fix = async () => {
    setBusy('fix')
    try {
      const { repaired, uploaded, left } = await fixPictures()
      notify(fixMessage(repaired + uploaded, left))
    } catch (error) { notify(errorText(error), 'error') } finally { setBusy('') }
  }

  const notices = [
    saveError ? <Notice key="save" tone="bad">{saveError}</Notice> : null,
    storageProblem ? <Notice key="storage" tone={setupError ? 'bad' : 'warn'} actions={<Button kind="primary" small busy={busy === 'storage'} onClick={setUp}>Set up</Button>}>
      {setupError || status?.storage.error || 'Picture storage is not set up, so email apps cannot show your pictures.'}
    </Notice> : null,
    problems.length ? <Notice key="pictures" actions={<Button small busy={busy === 'fix'} onClick={fix}>Fix</Button>}>
      {problems.length === 1 ? '1 picture in this signature will not show in email apps.' : `${problems.length} pictures in this signature will not show in email apps.`}
    </Notice> : null,
    iconError ? <Notice key="icons" actions={<Button small onClick={retryIcons}>Try again</Button>}>Social icons did not upload. {iconError}</Notice> : null,
    free ? <div key="free" className="notice edit-note" role="status">
      <Icon name="info" />
      <div className="notice-body"><p>Fields are paused while you edit freely.</p><div className="actions"><Button small onClick={showFields}>Use fields</Button></div></div>
    </div> : null,
  ].filter(Boolean)

  return <div className={free ? 'edit is-free' : 'edit'}>
    <div className="edit-side" ref={sideRef}>
      <div className="edit-bar">
        <div className="edit-group edit-group-start">
          <Menu align="left" label={`Signature: ${profile.label}`} items={menu}
            button={<><Icon name="signature" /><span>{profile.label}</span><Icon name="chevronDown" size={14} /></>} />
          <IconButton icon="undo2" label="Undo (Command Z)" disabled={!canUndo} onClick={undo} />
          <IconButton icon="redo2" label="Redo (Shift Command Z)" disabled={!canRedo} onClick={redo} />
        </div>
        <div className="edit-group edit-group-end">
          {free
            ? <Button icon="refreshCw" onClick={rebuild}>Rebuild from fields</Button>
            : <>
              <Segmented label="Preview screen" hideLabel value={settings.previewDevice} options={DEVICES} onChange={previewDevice => setSettings({ previewDevice })} />
              <Segmented label="Preview colors" hideLabel value={settings.previewDark ? 'dark' : 'light'} options={SHADES} onChange={shade => setSettings({ previewDark: shade === 'dark' })} />
            </>}
          <Toggle label="Edit freely" checked={free} onChange={on => on ? startFree() : showFields()} />
        </div>
      </div>
      {/* A middle click would open a linked part (the banner) in a new tab. The preview never opens links. */}
      <div className="edit-view" ref={viewRef} onAuxClick={event => { if ((event.target as HTMLElement).closest('.edit-paper a')) event.preventDefault() }}>
        {free
          ? <FreeformEditor key={profile.id} html={profile.freeform.html} onChange={next => setFreeform({ html: next, enabled: true })} />
          : <Paper html={html} dark={settings.previewDark} phone={settings.previewDevice === 'phone'} onPart={openPart} className="edit-paper" />}
      </div>
    </div>
    <div className="edit-controls">
      {free ? null : <SearchField value={query} onChange={setQuery} />}
      {notices.length ? <div className="edit-notices">{notices}</div> : null}
      {free ? null : <>
        <div className="edit-sections" ref={sectionsRef} hidden={nothingFound}>
          <FilterProvider value={find}>
            <EditUiContext.Provider value={ui}><EditSections /></EditUiContext.Provider>
          </FilterProvider>
        </div>
        {nothingFound ? <p className="edit-empty" role="status">No settings match "{find}"</p> : null}
      </>}
    </div>
  </div>
}
