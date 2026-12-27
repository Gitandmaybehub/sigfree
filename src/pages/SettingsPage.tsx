import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { FilterProvider, SearchField } from '../components/ui'
import { useSigfree } from '../state/store'
import BackupsGroup from './settings/BackupsGroup'
import LookGroup from './settings/LookGroup'
import { BehaviorGroup, LimitsGroup, ResetGroup, TimingGroup } from './settings/MoreGroups'
import PreviewGroup from './settings/PreviewGroup'
import StorageGroup from './settings/StorageGroup'
import { GroupsContext, isGroupId, readOpen, writeOpen } from './settings/util'
import type { GroupId, Groups } from './settings/util'
import './settings/settings.css'

/** The control Enter in Find moves to: a box, a switch or the chosen option, never a reset arrow or a slider. */
const FIRST_CONTROL = '.section-body :is(input:not([type="color"], [type="range"]), select, textarea, button:not(.reset, [tabindex="-1"])):not(:disabled)'
/** Anything you do yourself ends the keep-in-view after a jump. */
const USER_MOVES = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const

export default function SettingsPage() {
  const { route } = useSigfree()
  const [query, setQuery] = useState('')
  const find = query.trim()
  const [open, setOpenMap] = useState(readOpen)
  const [target, setTarget] = useState<{ id: GroupId } | null>(null)
  const [noMatch, setNoMatch] = useState(false)
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => { writeOpen(open) }, [open])
  const setOpen = useCallback((id: GroupId, value: boolean) => setOpenMap(old => ((old[id] ?? true) === value ? old : { ...old, [id]: value })), [])
  const reveal = useCallback((id: GroupId) => {
    setQuery('')
    setOpen(id, true)
    setTarget({ id })
  }, [setOpen])
  const groups = useMemo<Groups>(() => ({ isOpen: id => open[id] ?? true, setOpen, reveal }), [open, setOpen, reveal])

  // An address like #settings/backups opens that group and shows it.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- the address names the group to show.
    if (route.page === 'settings' && isGroupId(route.section)) reveal(route.section)
  }, [route, reveal])

  // Rows above the group can finish loading after the jump (the picture storage rows, the Mac copies),
  // so the group is kept in view until you scroll, click or type.
  useEffect(() => {
    const root = panel.current
    if (!target || !root) return
    const show = () => document.getElementById(`section-${target.id}`)?.scrollIntoView({ block: 'start' })
    const frame = window.requestAnimationFrame(show)
    let height = root.offsetHeight
    const observer = new ResizeObserver(() => {
      if (root.offsetHeight === height) return
      height = root.offsetHeight
      show()
    })
    observer.observe(root)
    const stop = () => observer.disconnect()
    const timer = window.setTimeout(stop, 2500)
    for (const name of USER_MOVES) window.addEventListener(name, stop, { passive: true })
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      stop()
      for (const name of USER_MOVES) window.removeEventListener(name, stop)
    }
  }, [target])

  // Each group hides itself when Find matches nothing in it. When all of them hide, one line says so.
  useLayoutEffect(() => {
    const root = panel.current
    if (!find || !root) return
    const check = () => setNoMatch(!root.querySelector(':scope > section.section'))
    check()
    const observer = new MutationObserver(check)
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class'] })
    return () => observer.disconnect()
  }, [find])
  const nothingFound = Boolean(find) && noMatch

  // Enter in Find goes to the first matching setting.
  const onFindKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' || !find || event.nativeEvent.isComposing) return
    const first = panel.current?.querySelector<HTMLElement>(FIRST_CONTROL)
    if (!first) return
    event.preventDefault()
    first.focus()
  }

  return <div className="set-page">
    <header className="set-head">
      <h1>Settings</h1>
      <div className="set-find" onKeyDown={onFindKey}>
        <SearchField value={query} onChange={setQuery} placeholder="Find a setting" />
      </div>
    </header>
    <GroupsContext.Provider value={groups}>
      <FilterProvider value={find}>
        <div className="panel set-panel" ref={panel} hidden={nothingFound}>
          <LookGroup />
          <PreviewGroup />
          <StorageGroup />
          <BackupsGroup />
          <TimingGroup />
          <BehaviorGroup />
          <LimitsGroup />
          <ResetGroup />
        </div>
      </FilterProvider>
    </GroupsContext.Provider>
    <p className="set-empty" role="status">{nothingFound ? `No settings match "${find}".` : ''}</p>
  </div>
}
