/* oxlint-disable react/only-export-components -- the provider and its hooks belong together. */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { IconShape, ImageSizes, SignatureData, StyleOpts } from '../types'
import type { IconUrls } from '../lib/icons'
import { BLANK_DATA, DEFAULT_STYLE, NAMED_PRESETS } from '../lib/presets'
import type { AppSettings } from '../lib/appSettings'
import { DEFAULT_APP_SETTINGS, applyAppSettings } from '../lib/appSettings'
import { api, ApiError, errorText } from '../lib/api'
import type { ServerSettings, ServerStatus, UrlCheck, Webmail } from '../lib/api'
import { blankProfile, loadAppSettings, loadIconUrls, localSavedAt, loadSizes, loadWorkspace, newProfileId, parseSavedState, presetProfile, saveAppSettings, saveIconUrls, saveSizes, saveWorkspace } from '../lib/storage'
import type { Freeform, Profile, SavedState, Workspace } from '../lib/storage'
import { fileFromLocal, iconParts, isFallbackIcon, isLocalPicture, mapProfilePictures, neededIconKeys, profilePictures, signatureHtml, withoutLocalPictures } from '../lib/output'
import type { OutputOptions } from '../lib/output'
import { editedPublished, webmailUpdate } from '../lib/webmail'
import { drawIcon } from '../lib/iconImage'
import { hostImage, uploadPhoto } from '../lib/upload'

export type Page = 'edit' | 'install' | 'settings'
export const PAGES: Page[] = ['edit', 'install', 'settings']
export interface Route { page: Page; section: string }

export interface Toast { id: number; text: string; tone: 'info' | 'error'; action?: { label: string; run: () => void } }

export interface ConfirmOptions { title: string; body?: string; confirm: string; cancel?: string; danger?: boolean }

/** Asks for one line of text, like a name. Resolves to the text, or null when cancelled. */
export interface PromptOptions { title: string; label: string; value?: string; confirm: string; placeholder?: string; maxLength?: number }

/** A picture email apps cannot load. 'local' lives only in this browser; 'broken' failed its online check. `profiles` holds profile ids. */
export interface PictureProblem { url: string; kind: 'local' | 'broken'; profiles: string[]; error: string }

export interface FixResult { repaired: number; uploaded: number; left: number }

export interface WebmailOptions { rules: Webmail['rules']; sites: Webmail['sites']; replies: boolean; defaultProfile: string }

export interface Sigfree {
  /* Signatures */
  workspace: Workspace
  profile: Profile
  setActive(id: string): void
  updateProfile(id: string, change: (profile: Profile) => Profile): void
  updateData(patch: Partial<SignatureData>): void
  updateStyle(patch: Partial<StyleOpts>): void
  setFreeform(next: Freeform): void
  addProfile(label: string, copyFrom?: string): string
  renameProfile(id: string, label: string): void
  deleteProfile(id: string): void
  resetProfile(id: string): void

  /** Steps back and forward through signature changes (not page or profile switches). */
  undo(): void
  redo(): void
  canUndo: boolean
  canRedo: boolean

  /* Output */
  sizes: ImageSizes
  icons: IconUrls
  htmlFor(profile: Profile, options?: OutputOptions): string
  /** Draws and hosts any missing social icons for these profiles. Returns the full icon list. */
  ensureIcons(profiles: Profile[]): Promise<IconUrls>
  iconPending: number
  /** '' when fine, 'storage' when picture storage is not ready, otherwise a reason. */
  iconProblem: string
  retryIcons(): void

  /* Pictures */
  /** `shownWidth` is for a picture as wide as the signature, so it stays sharp. */
  uploadPicture(file: File, shownWidth?: number): Promise<string>
  uploads: number
  checks: Record<string, UrlCheck>
  checking: boolean
  checkPictures(urls?: string[]): Promise<Record<string, UrlCheck>>
  pictureProblems: PictureProblem[]
  fixPictures(): Promise<FixResult>

  /* App settings (this browser) and server settings (this Mac) */
  settings: AppSettings
  setSettings(patch: Partial<AppSettings>): void
  resetSettings(): void
  serverSettings: ServerSettings | null
  saveServerSettings(patch: Partial<ServerSettings>): Promise<ServerSettings>
  setupStorage(): Promise<void>

  /* Server */
  status: ServerStatus | null
  offline: string
  refreshStatus(): Promise<ServerStatus | null>
  serverSavedAt: number
  saveError: string

  /* Browser add-on */
  webmail: Webmail | null
  publishWebmail(id: string): Promise<void>
  saveWebmailOptions(patch: Partial<WebmailOptions>): Promise<void>

  /* Backups */
  snapshot(): SavedState
  importBackup(raw: unknown): string
  restoreMacBackup(name: string): Promise<string>

  /* Navigation and messages */
  route: Route
  go(page: Page, section?: string): void
  notify(text: string, tone?: Toast['tone'], action?: Toast['action']): void
  toasts: Toast[]
  dismiss(id: number): void
  confirm(options: ConfirmOptions): Promise<boolean>
  confirmState: (ConfirmOptions & { answer: (yes: boolean) => void }) | null
  prompt(options: PromptOptions): Promise<string | null>
  promptState: (PromptOptions & { answer: (value: string | null) => void }) | null
}

const Context = createContext<Sigfree | null>(null)

export function useSigfree(): Sigfree {
  const value = useContext(Context)
  if (!value) throw new Error('useSigfree must be used inside SigfreeProvider.')
  return value
}

/** What each style setting goes back to: the defaults, plus the starting colors of a starting profile. */
export function styleDefaults(profile: Pick<Profile, 'id'>): StyleOpts {
  return { ...DEFAULT_STYLE, ...(NAMED_PRESETS.find(preset => preset.key === profile.id)?.style ?? {}) }
}

/** What each detail goes back to: the starting profile's details, or empty for a profile you added. */
export function dataDefaults(profile: Pick<Profile, 'id'>): SignatureData {
  return NAMED_PRESETS.find(preset => preset.key === profile.id)?.build() ?? { ...BLANK_DATA, socials: {} }
}

const readRoute = (): Route => {
  const [page = '', section = ''] = location.hash.replace(/^#\/?/, '').split('/')
  return { page: (PAGES as string[]).includes(page) ? page as Page : page === 'export' ? 'install' : 'edit', section: (() => { try { return decodeURIComponent(section) } catch { return '' } })() }
}

const today = () => new Date().toLocaleDateString('en-CA')
/** Links the Mac can point at the same picture in new storage: content-named uploads, and the fixed
 *  starter links from the old storage (OLD_STARTER_PICTURES in scripts/server.mjs). */
const UPLOAD_NAME = /\/uploads\/[0-9a-f]{64}\.(?:png|jpg|gif)(?:[?#].*)?$|\/Gitandmaybehub\/sigfree-assets(?:\/main|@main)\/(?:logo|photo)(?:-\d+)?\.(?:png|jpg)(?:[?#].*)?$/

export function SigfreeProvider({ children }: { children: ReactNode }) {
  const [boot] = useState(loadWorkspace)
  const [workspace, setWorkspace] = useState<Workspace>(boot.workspace)
  const [settings, setSettingsState] = useState<AppSettings>(loadAppSettings)
  const [sizes, setSizes] = useState<ImageSizes>(loadSizes)
  const [icons, setIconsState] = useState<IconUrls>(loadIconUrls)
  const [status, setStatus] = useState<ServerStatus | null>(null)
  const [offline, setOffline] = useState('')
  const [serverSettings, setServerSettings] = useState<ServerSettings | null>(null)
  const [webmail, setWebmail] = useState<Webmail | null>(null)
  const [synced, setSynced] = useState(false)
  const [serverSavedAt, setServerSavedAt] = useState(0)
  const [saveError, setSaveError] = useState('')
  const [macSaveError, setMacSaveError] = useState('')
  const [toasts, setToasts] = useState<Toast[]>([])
  const [uploads, setUploads] = useState(0)
  const [checks, setChecks] = useState<Record<string, UrlCheck>>({})
  const [checking, setChecking] = useState(false)
  const [iconPending, setIconPending] = useState(0)
  const [iconProblem, setIconProblem] = useState('')
  const [iconAttempt, setIconAttempt] = useState(0)
  const [route, setRoute] = useState<Route>(readRoute)
  const [confirmState, setConfirmState] = useState<Sigfree['confirmState']>(null)
  const [promptState, setPromptState] = useState<Sigfree['promptState']>(null)

  const history = useRef({ past: [] as Workspace[], future: [] as Workspace[], base: workspace, pending: false, skip: false })
  const iconsRef = useRef(icons)
  const latest = useRef(workspace)
  const toastId = useRef(0)
  const repairTried = useRef(new Set<string>())
  const localBaseline = useRef(workspace)
  const localStamp = useRef(localSavedAt())
  const macStamp = useRef(0)
  const macQueue = useRef(Promise.resolve())
  const webmailQueue = useRef(Promise.resolve())
  const hasMacCopy = useRef(false)
  const macOrigin = useRef({ workspace, settings })
  const pauseMacWrites = useRef(false)
  const hydrated = useRef(false)
  const readingCopy = useRef(false)

  const profile = workspace.profiles.find(item => item.id === workspace.active) ?? workspace.profiles[0]

  /* ---------- Messages ---------- */

  const toastTime = useRef(settings.toastTime)
  useEffect(() => { toastTime.current = settings.toastTime }, [settings.toastTime])
  const dismiss = useCallback((id: number) => setToasts(list => list.filter(toast => toast.id !== id)), [])
  const notify = useCallback((text: string, tone: Toast['tone'] = 'info', action?: Toast['action']) => {
    const id = ++toastId.current
    setToasts(list => [...list.filter(toast => toast.text !== text).slice(-2), { id, text, tone, action }])
    // Messages with a button stay longer, so there is time to press it.
    window.setTimeout(() => dismiss(id), toastTime.current * (tone === 'error' || action ? 2 : 1))
  }, [dismiss])

  const confirm = useCallback((options: ConfirmOptions) => new Promise<boolean>(resolve => {
    setConfirmState({ ...options, answer: yes => { setConfirmState(null); resolve(yes) } })
  }), [])

  const prompt = useCallback((options: PromptOptions) => new Promise<string | null>(resolve => {
    setPromptState({ ...options, answer: value => { setPromptState(null); resolve(value) } })
  }), [])

  /* ---------- Navigation ---------- */

  useEffect(() => {
    const onHash = () => setRoute(readRoute())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const go = useCallback((page: Page, section = '') => {
    const hash = `#${page}${section ? `/${encodeURIComponent(section)}` : ''}`
    if (location.hash === hash) setRoute(readRoute())
    else location.hash = hash
  }, [])

  /* ---------- Saving in this browser ---------- */

  useLayoutEffect(() => { latest.current = workspace }, [workspace])
  const flushLocal = useCallback(() => {
    const next = latest.current
    if (next === localBaseline.current) return
    if (localSavedAt() !== localStamp.current) {
      setSaveError('Another tab saved changes. Save a backup file in Settings before reloading.'); return
    }
    try {
      saveWorkspace(next); localBaseline.current = next; localStamp.current = localSavedAt(); setSaveError('')
    } catch { setSaveError('This browser could not save your last change. Save a backup file from Settings.') }
  }, [])
  useEffect(() => {
    const timer = window.setTimeout(flushLocal, settings.saveDelay)
    return () => window.clearTimeout(timer)
  }, [workspace, settings.saveDelay, flushLocal])
  useEffect(() => {
    window.addEventListener('pagehide', flushLocal)
    return () => window.removeEventListener('pagehide', flushLocal)
  }, [flushLocal])
  useEffect(() => { applyAppSettings(settings); saveAppSettings(settings) }, [settings])
  useEffect(() => { saveSizes(sizes) }, [sizes])

  const setIcons = useCallback((next: IconUrls) => { iconsRef.current = next; setIconsState(next); saveIconUrls(next) }, [])

  /* ---------- The copy on this Mac ---------- */

  const readServerCopy = useCallback(async () => {
    if (readingCopy.current || hydrated.current) return
    readingCopy.current = true
    try {
      const { state, savedAt } = await api.state()
      macStamp.current = savedAt
      hasMacCopy.current = Boolean(state)
      setServerSavedAt(savedAt)
      // A browser that never saved anything gets everything back from the Mac.
      if (!boot.found && state && latest.current !== boot.workspace) {
        // While the first load was slow, someone started a different signature. Keep both copies.
        pauseMacWrites.current = true
        setMacSaveError('A saved workspace was found on this Mac. Your new edits are in this browser. Save a backup file before restoring the Mac copy in Settings.')
      }
      if (!boot.found && state && latest.current === boot.workspace) {
        try {
          const parsed = parseSavedState(state)
          if (parsed.kind === 'all') {
            macOrigin.current = {workspace:parsed.state.workspace, settings:parsed.state.settings ?? macOrigin.current.settings}
            history.current.skip = true
            setWorkspace(parsed.state.workspace)
            if (parsed.state.settings) setSettingsState(parsed.state.settings)
            setSizes(old => ({ ...parsed.state.sizes, ...old }))
            setIcons({ ...parsed.state.icons, ...iconsRef.current })
            notify('Your signatures came back from the copy on this Mac.')
          }
        } catch { /* A damaged copy is skipped. Daily backups stay listed in Settings. */ }
      }
      hydrated.current = true
      setSynced(true)
    } catch { /* Tried again when SigFree answers. */ } finally { readingCopy.current = false }
  }, [boot, notify, setIcons])

  const missing = useRef({ settings: true, webmail: true })
  const readMacOptions = useCallback(() => {
    if (missing.current.settings) {
      missing.current.settings = false
      api.settings().then(setServerSettings).catch(() => { missing.current.settings = true })
    }
    if (missing.current.webmail) {
      missing.current.webmail = false
      api.webmail().then(setWebmail).catch(() => { missing.current.webmail = true })
    }
  }, [])
  // oxlint-disable-next-line react/set-state-in-effect -- reads the initial workspace and options asynchronously.
  useEffect(() => { void readServerCopy(); readMacOptions() }, [readServerCopy, readMacOptions])

  const snapshot = useCallback((): SavedState => ({ version: 2, workspace, settings, sizes, icons }), [workspace, settings, sizes, icons])

  const lastMac = useRef<SavedState | null>(null)
  useEffect(() => {
    if (!synced || !settings.serverBackup || pauseMacWrites.current) return
    const next = snapshot()
    const initial = !lastMac.current
    // Opening a browser is not an edit. Only seed an empty Mac from an existing browser workspace.
    if (initial) lastMac.current = next
    const untouched = next.workspace === macOrigin.current.workspace && next.settings === macOrigin.current.settings
    if (initial && ((hasMacCopy.current && untouched) || (!boot.found && next.workspace === boot.workspace))) return
    if (!boot.found && !hasMacCopy.current && next.workspace === boot.workspace) return
    if (!initial && lastMac.current?.workspace === next.workspace && lastMac.current?.settings === next.settings) return
    let current = true
    const timer = window.setTimeout(() => {
      macQueue.current = macQueue.current.then(async () => {
        if (!current || localSavedAt() !== localStamp.current) return
        const answer = await api.saveState(next, macStamp.current)
        macStamp.current = answer.savedAt; lastMac.current = next; hasMacCopy.current = true
        setServerSavedAt(answer.savedAt); setMacSaveError('')
      }).catch(error => setMacSaveError(errorText(error)))
    }, settings.serverSaveDelay)
    return () => { current = false; window.clearTimeout(timer) }
  }, [boot, snapshot, synced, settings.serverBackup, settings.serverSaveDelay])

  /* ---------- Server status ---------- */

  const refreshStatus = useCallback(async () => {
    try {
      const next = await api.status()
      setStatus(next); setOffline(''); readMacOptions()
      if (!synced) void readServerCopy()
      return next
    } catch (error) { setOffline(errorText(error)); return null }
  }, [synced, readServerCopy, readMacOptions])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- the status arrives later from the Mac.
    void refreshStatus()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refreshStatus() }, settings.statusEvery * 1000)
    const onShow = () => { if (document.visibilityState === 'visible') void refreshStatus() }
    document.addEventListener('visibilitychange', onShow)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onShow) }
  }, [refreshStatus, settings.statusEvery])

  /* ---------- Undo and redo ---------- */

  const [historyFlags, setHistoryFlags] = useState({ undo: false, redo: false })
  const syncHistory = useCallback(() => {
    const h = history.current
    setHistoryFlags({ undo: h.past.length > 0 || h.pending, redo: h.future.length > 0 })
  }, [])
  useEffect(() => {
    const h = history.current
    if (h.skip) { h.skip = false; h.base = workspace; return }
    // Switching profiles is not a change worth undoing.
    if (workspace.profiles === h.base.profiles && workspace.removed === h.base.removed) { h.base = workspace; return }
    h.pending = true
    // oxlint-disable-next-line react/set-state-in-effect -- the Undo button turns on as soon as something changed.
    syncHistory()
    // Quick changes in a row (typing, dragging a slider) become one step.
    const timer = window.setTimeout(() => {
      h.past = [...h.past.slice(-99), h.base]
      h.future = []
      h.base = workspace
      h.pending = false
      syncHistory()
    }, 450)
    return () => window.clearTimeout(timer)
  }, [workspace, syncHistory])
  // Undo shows the signature it changed, so the change is visible.
  const travel = useCallback((next: Workspace) => {
    history.current.skip = true
    history.current.base = next
    history.current.pending = false
    setWorkspace(next)
    syncHistory()
  }, [syncHistory])
  const undo = useCallback(() => {
    const h = history.current
    const current = latest.current
    if (h.pending) { h.future = [current, ...h.future].slice(0, 100); travel(h.base); return }
    const target = h.past.at(-1)
    if (!target) return
    h.past = h.past.slice(0, -1)
    h.future = [current, ...h.future].slice(0, 100)
    travel(target)
  }, [travel])
  const redo = useCallback(() => {
    const h = history.current
    const [target, ...rest] = h.future
    if (!target) return
    h.past = [...h.past, latest.current].slice(-100)
    h.future = rest
    travel(target)
  }, [travel])
  const canUndo = historyFlags.undo
  const canRedo = historyFlags.redo

  /* ---------- Profiles ---------- */

  const updateProfile = useCallback((id: string, change: (item: Profile) => Profile) => {
    setWorkspace(ws => ({ ...ws, profiles: ws.profiles.map(item => item.id === id ? change(item) : item) }))
  }, [])
  const updateData = useCallback((patch: Partial<SignatureData>) => updateProfile(profile.id, item => ({ ...item, data: { ...item.data, ...patch } })), [profile.id, updateProfile])
  const updateStyle = useCallback((patch: Partial<StyleOpts>) => updateProfile(profile.id, item => ({ ...item, style: { ...item.style, ...patch } })), [profile.id, updateProfile])
  const setFreeform = useCallback((next: Freeform) => updateProfile(profile.id, item => ({ ...item, freeform: next })), [profile.id, updateProfile])
  const setActive = useCallback((id: string) => setWorkspace(ws => ws.profiles.some(item => item.id === id) ? { ...ws, active: id } : ws), [])

  const addProfile = useCallback((label: string, copyFrom?: string) => {
    const name = label.trim().slice(0, 60) || 'New signature'
    const source = copyFrom ? latest.current.profiles.find(item => item.id === copyFrom) : undefined
    const next: Profile = source ? { ...structuredClone(source), id: newProfileId(), label: name } : blankProfile(name)
    setWorkspace(ws => ({ ...ws, profiles: [...ws.profiles, next], active: next.id }))
    return next.id
  }, [])
  const renameProfile = useCallback((id: string, label: string) => {
    const name = label.trim().slice(0, 60)
    if (name) updateProfile(id, item => ({ ...item, label: name }))
  }, [updateProfile])
  const deleteProfile = useCallback((id: string) => {
    setWorkspace(ws => {
      if (ws.profiles.length < 2) return ws
      const profiles = ws.profiles.filter(item => item.id !== id)
      const removed = NAMED_PRESETS.some(preset => preset.key === id) ? [...new Set([...ws.removed, id])] : ws.removed
      return { profiles, removed, active: ws.active === id ? profiles[0].id : ws.active }
    })
  }, [])
  const resetProfile = useCallback((id: string) => {
    updateProfile(id, item => {
      const fresh = presetProfile(id) ?? blankProfile(item.label)
      return { ...fresh, id: item.id, label: item.label }
    })
  }, [updateProfile])

  /* ---------- Output ---------- */

  const htmlFor = useCallback((item: Profile, options: OutputOptions = {}) => signatureHtml(item, icons, sizes, options), [icons, sizes])

  const hostIcon = useCallback(async (key: string) => {
    const { network, color, shape } = iconParts(key)
    const { url } = await hostImage(await drawIcon(network, color, shape as IconShape))
    setIcons({ ...iconsRef.current, [key]: url })
    return url
  }, [setIcons])

  const ensureIcons = useCallback(async (list: Profile[]) => {
    for (const key of new Set(list.flatMap(neededIconKeys))) if (!iconsRef.current[key]) await hostIcon(key)
    return iconsRef.current
  }, [hostIcon])

  const neededKey = neededIconKeys(profile).join(',')
  const storageReady = status ? status.storage.ok : null
  useEffect(() => {
    if (storageReady !== true) return
    const missing = neededKey.split(',').filter(key => key && !iconsRef.current[key])
    if (!missing.length) return
    let cancelled = false
    const timer = window.setTimeout(async () => {
      setIconPending(missing.length); setIconProblem('')
      for (const key of missing) {
        if (cancelled) return
        try { if (!iconsRef.current[key]) await hostIcon(key) } catch (error) {
          if (cancelled) return
          const storage = error instanceof ApiError && error.code === 'storage'
          setIconProblem(storage ? 'storage' : errorText(error))
          if (storage) break
        }
        if (!cancelled) setIconPending(count => Math.max(0, count - 1))
      }
      if (!cancelled) setIconPending(0)
    }, settings.iconDelay)
    return () => { cancelled = true; window.clearTimeout(timer); setIconPending(0) }
  }, [neededKey, settings.iconDelay, storageReady, iconAttempt, hostIcon])
  const retryIcons = useCallback(() => { setIconProblem(''); setIconAttempt(count => count + 1) }, [])

  /* ---------- Pictures ---------- */

  const uploadPicture = useCallback(async (file: File, shownWidth?: number) => {
    setUploads(count => count + 1)
    try {
      const hosted = await uploadPhoto(file, serverSettings?.maxImagePx ?? 480, shownWidth)
      setSizes(old => ({ ...old, [hosted.url]: { w: hosted.width, h: hosted.height } }))
      setChecks(old => ({ ...old, [hosted.url]: { ok: true, status: 200, type: '', width: hosted.width, height: hosted.height, bytes: hosted.bytes, error: '' } }))
      return hosted.url
    } finally { setUploads(count => count - 1) }
  }, [serverSettings?.maxImagePx])

  const pictureUses = useMemo(() => {
    const uses = new Map<string, string[]>()
    for (const item of workspace.profiles) for (const url of profilePictures(item, icons)) uses.set(url, [...(uses.get(url) ?? []), item.id])
    return uses
  }, [workspace.profiles, icons])
  const onlineKey = [...pictureUses.keys()].filter(url => url.startsWith('https://') && !isFallbackIcon(url)).sort().join('\n')

  const checkPictures = useCallback(async (urls?: string[]) => {
    const list = [...new Set(urls ?? onlineKey.split('\n'))].filter(url => url.startsWith('https://') && !isFallbackIcon(url))
    const results: Record<string, UrlCheck> = {}
    if (!list.length) return results
    setChecking(true)
    try {
      for (let i = 0; i < list.length; i += 40) Object.assign(results, await api.checkUrls(list.slice(i, i + 40)))
    } finally { setChecking(false) }
    setChecks(old => ({ ...old, ...results }))
    const measured = Object.entries(results).filter(([, result]) => result.ok && result.width > 0 && result.height > 0)
    if (measured.length) setSizes(old => ({ ...old, ...Object.fromEntries(measured.map(([url, result]) => [url, { w: result.width, h: result.height }])) }))
    return results
  }, [onlineKey])

  // New pictures get checked a moment after they appear, which also learns their real size.
  useEffect(() => {
    if (!settings.checkPictures || !onlineKey) return
    const unknown = onlineKey.split('\n').filter(url => !checks[url])
    if (!unknown.length) return
    const timer = window.setTimeout(() => { checkPictures(unknown).catch(() => {}) }, 1200)
    return () => window.clearTimeout(timer)
  }, [onlineKey, checks, settings.checkPictures, checkPictures])

  const applyPictureMap = useCallback((map: Record<string, string>) => {
    if (!Object.keys(map).length) return
    const iconEntries = Object.entries(iconsRef.current)
    if (iconEntries.some(([, url]) => Boolean(map[url]))) setIcons(Object.fromEntries(iconEntries.map(([key, url]) => [key, map[url] ?? url])))
    setWorkspace(ws => ({ ...ws, profiles: ws.profiles.map(item => profilePictures(item, {}).some(url => map[url]) ? mapProfilePictures(item, url => map[url] ?? url) : item) }))
    setSizes(old => {
      const next = { ...old }
      for (const [from, to] of Object.entries(map)) if (old[from] && !old[to]) next[to] = old[from]
      return next
    })
  }, [setIcons])

  const pictureProblems = useMemo(() => {
    const list: PictureProblem[] = []
    for (const [url, ids] of pictureUses) {
      if (isLocalPicture(url)) list.push({ url, kind: 'local', profiles: ids, error: 'Saved only in this browser, so email apps cannot show it.' })
      else if (checks[url] && !checks[url].ok) list.push({ url, kind: 'broken', profiles: ids, error: checks[url].error || 'This picture does not load.' })
    }
    return list
  }, [pictureUses, checks])

  // Pictures from the old storage that this Mac's storage also has get their links fixed on their own.
  useEffect(() => {
    if (!settings.autoRepair || storageReady !== true) return
    const broken = pictureProblems.filter(item => item.kind === 'broken' && UPLOAD_NAME.test(item.url) && !repairTried.current.has(item.url)).map(item => item.url).slice(0, 40)
    if (!broken.length) return
    broken.forEach(url => repairTried.current.add(url))
    api.repairUrls(broken).then(async map => {
      const count = Object.keys(map).length
      if (!count) return
      applyPictureMap(map)
      await checkPictures(Object.values(map)).catch(() => ({}))
      notify(count === 1 ? 'Fixed 1 picture link.' : `Fixed ${count} picture links.`)
    }).catch(() => {})
  }, [pictureProblems, settings.autoRepair, storageReady, applyPictureMap, checkPictures, notify])

  const fixPictures = useCallback(async (): Promise<FixResult> => {
    let repaired = 0, uploaded = 0
    const broken = pictureProblems.filter(item => item.kind === 'broken').map(item => item.url)
    if (broken.length) {
      const map = await api.repairUrls(broken.slice(0, 40))
      repaired = Object.keys(map).length
      applyPictureMap(map)
      if (repaired) await checkPictures(Object.values(map)).catch(() => ({}))
    }
    const local = pictureProblems.filter(item => item.kind === 'local')
    const moved: Record<string, string> = {}
    for (const item of local) {
      try { moved[item.url] = await uploadPicture(await fileFromLocal(item.url)) } catch (error) {
        if (error instanceof ApiError && error.code === 'storage') { applyPictureMap(moved); throw error }
      }
    }
    uploaded = Object.keys(moved).length
    applyPictureMap(moved)
    return { repaired, uploaded, left: broken.length - repaired + local.length - uploaded }
  }, [pictureProblems, applyPictureMap, checkPictures, uploadPicture])

  /* ---------- Settings ---------- */

  const setSettings = useCallback((patch: Partial<AppSettings>) => setSettingsState(old => ({ ...old, ...patch })), [])
  const resetSettings = useCallback(() => setSettingsState({ ...DEFAULT_APP_SETTINGS }), [])
  const saveServerSettings = useCallback(async (patch: Partial<ServerSettings>) => {
    const next = await api.saveSettings(patch)
    setServerSettings(next)
    void refreshStatus()
    return next
  }, [refreshStatus])
  const setupStorage = useCallback(async () => {
    await api.setupStorage()
    await refreshStatus()
    setIconProblem('')
    setIconAttempt(count => count + 1)
  }, [refreshStatus])

  /* ---------- Browser add-on ---------- */

  const ready = useMemo(() => Object.fromEntries(workspace.profiles.map(item => [item.id, {
    label: item.label,
    html: withoutLocalPictures(signatureHtml(item, icons, sizes)),
    outlookHtml: withoutLocalPictures(signatureHtml(item, icons, sizes, { safeFonts: true })),
  }])), [workspace.profiles, icons, sizes])
  const baseline = useRef<typeof ready | null>(null)
  const writeWebmail = useCallback((fn: (base: Webmail) => Omit<Webmail, 'updatedAt'> | null) => {
    const run = webmailQueue.current.then(async () => {
      const base = await api.webmail()
      const body = fn(base)
      if (body) setWebmail(await api.saveWebmail(body, base.updatedAt))
    })
    webmailQueue.current = run.catch(() => {})
    return run
  }, [])
  const saveWebmailOptions = useCallback((patch: Partial<WebmailOptions>) =>
    writeWebmail(base => webmailUpdate(base, patch, {}, ready)), [writeWebmail, ready])
  const publishWebmail = useCallback(async (id: string) => {
    if (!ready[id]?.html) throw new Error('This signature is empty.')
    await writeWebmail(base => webmailUpdate(base, { defaultProfile: id }, { [id]: ready[id] }, ready))
  }, [writeWebmail, ready])
  useEffect(() => {
    if (!synced || !webmail || !settings.addonSync) { baseline.current = null; return }
    const before = baseline.current
    if (!before || before === ready) { baseline.current = ready; return }
    if (!Object.keys(editedPublished(before, ready, webmail)).length) { baseline.current = ready; return }
    const timer = window.setTimeout(() => {
      void writeWebmail(base => {
        const changes = editedPublished(before, ready, base)
        return Object.keys(changes).length ? webmailUpdate(base, {}, changes, ready) : null
      }).then(() => { baseline.current = ready }).catch(error => notify(errorText(error), 'error'))
    }, settings.serverSaveDelay)
    return () => window.clearTimeout(timer)
  }, [ready, webmail, synced, settings.addonSync, settings.serverSaveDelay, writeWebmail, notify])

  /* ---------- Backups ---------- */

  const importBackup = useCallback((raw: unknown) => {
    const parsed = parseSavedState(raw)
    if (parsed.kind === 'one') {
      const label = `Backup ${today()}`
      const next: Profile = { id: newProfileId(), label, ...parsed.profile }
      setWorkspace(ws => ({ ...ws, profiles: [...ws.profiles, next], active: next.id }))
      return `Added the backup as "${label}".`
    }
    setWorkspace(parsed.state.workspace)
    if (parsed.state.settings) setSettingsState(parsed.state.settings)
    setSizes(old => ({ ...old, ...parsed.state.sizes }))
    setIcons({ ...iconsRef.current, ...parsed.state.icons })
    const count = parsed.state.workspace.profiles.length
    return count === 1 ? 'Restored 1 signature.' : `Restored ${count} signatures.`
  }, [setIcons])

  const restoreMacBackup = useCallback(async (name: string) => {
    const { state } = await api.backup(name)
    const current = await api.state()
    const message = importBackup(state)
    macStamp.current = current.savedAt; localStamp.current = localSavedAt(); pauseMacWrites.current = false; setMacSaveError('')
    return message
  }, [importBackup])

  const value: Sigfree = {
    workspace, profile, setActive, updateProfile, updateData, updateStyle, setFreeform, addProfile, renameProfile, deleteProfile, resetProfile,
    undo, redo, canUndo, canRedo,
    sizes, icons, htmlFor, ensureIcons, iconPending, iconProblem, retryIcons,
    uploadPicture, uploads, checks, checking, checkPictures, pictureProblems, fixPictures,
    settings, setSettings, resetSettings, serverSettings, saveServerSettings, setupStorage,
    status, offline, refreshStatus, serverSavedAt, saveError: saveError || macSaveError,
    webmail, saveWebmailOptions, publishWebmail,
    snapshot, importBackup, restoreMacBackup,
    route, go, notify, toasts, dismiss, confirm, confirmState, prompt, promptState,
  }
  return <Context.Provider value={value}>{children}</Context.Provider>
}
