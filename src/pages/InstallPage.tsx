import { nextFrameResize } from '../lib/resize'
/* The Install page: puts a signature into each mail app you use.
   1100px and wider: the ways to install on the left, the signature on the right, stuck in view.
   Narrower: one column, signature first. A link like #install/pictures opens that part and scrolls to it. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSigfree } from '../state/store'
import { Button, Icon, Notice, Section, Segmented } from '../components/ui'
import Paper from '../components/Paper'
import AppleMail from './install/AppleMail'
import Addon from './install/Addon'
import CopyPaste from './install/CopyPaste'
import Files from './install/Files'
import Pictures from './install/Pictures'
import { smoothMotion, useEvenColumns, useFixPictures, useReadyIcons, withoutLocalPictures } from './install/util'
import './install/install.css'

const SECTIONS = [
  { id: 'mail', title: 'Apple Mail' },
  { id: 'addon', title: 'Gmail, Outlook and iCloud.com in Chrome' },
  { id: 'copy', title: 'Copy and paste' },
  { id: 'files', title: 'Files' },
  { id: 'pictures', title: 'Pictures' },
] as const
type SectionId = typeof SECTIONS[number]['id']
type OpenState = Record<SectionId, boolean>

const IDS = new Set<string>(SECTIONS.map(section => section.id))
const isSection = (id: string): id is SectionId => IDS.has(id)
const OPEN_KEY = 'sigfree.install-open.v1'
const DEFAULT_OPEN: OpenState = { mail: true, addon: true, copy: false, files: false, pictures: false }
/** Past this many signatures, a menu takes over from the side by side choices. */
const SIDE_BY_SIDE = 4
/** How long a section opened by a link is kept in place while the parts above it fill in. */
const HOLD_MS = 2500
const HOLD_EVENTS = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const

function readOpen(): OpenState {
  const open = { ...DEFAULT_OPEN }
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(OPEN_KEY) || 'null')
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [id, value] of Object.entries(raw)) if (isSection(id) && typeof value === 'boolean') open[id] = value
    }
  } catch { /* Private windows can block storage. The defaults are used. */ }
  return open
}

function saveOpen(open: OpenState): void {
  try { localStorage.setItem(OPEN_KEY, JSON.stringify(open)) } catch { /* Remembered again once storage works. */ }
}

export default function InstallPage() {
  const { workspace, profile: active, htmlFor, pictureProblems, uploads, settings, route, go } = useSigfree()
  const profiles = workspace.profiles

  /* ---------- Which signature ---------- */

  const [chosen, setChosen] = useState(active.id)
  const profile = profiles.find(item => item.id === chosen) ?? active
  const waiting = useReadyIcons(profile) || uploads > 0
  // What email apps get. Pictures saved only in this browser stay out, since no app can load them.
  const html = useMemo(() => withoutLocalPictures(htmlFor(profile)), [htmlFor, profile])
  const fixer = useFixPictures()
  const problems = pictureProblems.filter(item => item.profiles.includes(profile.id)).length
  const pickerRef = useEvenColumns<HTMLDivElement>()

  /* ---------- Preview: shrinks to fit its column, so it never scrolls sideways ---------- */

  const viewRef = useRef<HTMLDivElement>(null)
  const fit = useCallback(() => {
    const view = viewRef.current
    const inner = view?.querySelector<HTMLElement>('.paper-inner')
    if (!view || !inner?.parentElement) return
    view.style.setProperty('--install-zoom', '1')
    const scale = Math.floor(Math.min(1, inner.parentElement.clientWidth / Math.max(1, inner.scrollWidth)) * 100) / 100
    view.style.setProperty('--install-zoom', String(Math.max(0.4, scale)))
  }, [])
  useLayoutEffect(() => { fit() }, [html, settings.textSize, fit])
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    let width = view.clientWidth
    const observer = nextFrameResize(() => { if (view.clientWidth !== width) { width = view.clientWidth; fit() } })
    observer.observe(view)
    return () => observer.disconnect()
  }, [fit])

  /* ---------- Sections ---------- */

  const [open, setOpenState] = useState<OpenState>(readOpen)
  useEffect(() => saveOpen(open), [open])
  const setOpen = (id: SectionId, value: boolean) => setOpenState(old => old[id] === value ? old : { ...old, [id]: value })

  const rootRef = useRef<HTMLDivElement>(null)
  const motion = useRef(settings.motion)
  useLayoutEffect(() => { motion.current = settings.motion }, [settings.motion])
  const firstRoute = useRef(true)
  const [jump, setJump] = useState<{ id: SectionId; smooth: boolean } | null>(null)

  // A link like #install/pictures opens that section, on load and whenever the link changes.
  useEffect(() => {
    const smooth = !firstRoute.current
    firstRoute.current = false
    if (route.page !== 'install' || !isSection(route.section)) return
    const id = route.section
    // oxlint-disable-next-line react/set-state-in-effect -- the address bar is outside React; this follows it.
    setOpenState(old => old[id] ? old : { ...old, [id]: true })
    setJump({ id, smooth })
  }, [route])

  useEffect(() => {
    if (!jump) return
    const root = rootRef.current
    const place = (smooth: boolean) => document.getElementById(`section-${jump.id}`)?.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' })
    // The parts above it fill in a moment later (Mail and the add-on wait for SigFree's answer, pictures load)
    // and push it down, so it is kept in place for a moment, until you scroll or click yourself.
    let placed = false
    let height = root?.offsetHeight ?? 0
    const observer = nextFrameResize(() => {
      const next = root?.offsetHeight ?? 0
      if (next === height) return
      height = next
      if (placed) place(false)
    })
    let timer = 0
    const release = () => {
      observer.disconnect()
      HOLD_EVENTS.forEach(name => window.removeEventListener(name, release))
      window.clearTimeout(timer)
    }
    // A frame later, once the section is open and the app's own scroll to the top is done.
    const frame = window.requestAnimationFrame(() => { placed = true; place(jump.smooth && smoothMotion(motion.current)) })
    if (root) observer.observe(root)
    HOLD_EVENTS.forEach(name => window.addEventListener(name, release, { passive: true }))
    timer = window.setTimeout(release, HOLD_MS)
    return () => { window.cancelAnimationFrame(frame); release() }
  }, [jump])

  const body = (id: SectionId) => {
    if (id === 'mail') return <AppleMail />
    if (id === 'addon') return <Addon profile={profile} />
    if (id === 'copy') return <CopyPaste profile={profile} html={html} waiting={waiting} />
    if (id === 'files') return <Files profile={profile} html={html} waiting={waiting} />
    return <Pictures profile={profile} fixer={fixer} />
  }

  const choices = profiles.map(item => ({ value: item.id, label: item.label }))

  return <div className="install" ref={rootRef}>
    <h1 className="sr-only">Install</h1>
    {problems ? <Notice actions={<>
      <Button small kind="primary" icon="wand" busy={fixer.fixing} onClick={() => { void fixer.fix() }}>Fix</Button>
      <Button small kind="quiet" onClick={() => go('install', 'pictures')}>See pictures</Button>
    </>}>
      {problems === 1 ? '1 picture in this signature will not show in email apps.' : `${problems} pictures in this signature will not show in email apps.`}
    </Notice> : null}
    <div className="install-grid">
      <div className="install-side">
        {profiles.length > SIDE_BY_SIDE
          ? <span className="select install-pick"><select aria-label="Signature" value={profile.id} onChange={e => setChosen(e.target.value)}>
            {choices.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select><Icon name="chevronDown" size={14} /></span>
          : profiles.length > 1
            ? <div className="install-even" ref={pickerRef}><Segmented label="Signature" hideLabel value={profile.id} options={choices} onChange={setChosen} /></div>
            : null}
        <div className="install-view" ref={viewRef}><Paper html={html} dark={settings.previewDark} className="install-paper" /></div>
      </div>
      <div className="install-main">
        {SECTIONS.map(section => <Section key={section.id} id={section.id} title={section.title} open={open[section.id]} onToggle={value => setOpen(section.id, value)}>
          {body(section.id)}
        </Section>)}
      </div>
    </div>
  </div>
}
