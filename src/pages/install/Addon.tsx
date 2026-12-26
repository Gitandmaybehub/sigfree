/* The Chrome add-on for Gmail, Outlook and iCloud.com: getting it into Chrome, whether it works, and which signature
   it adds where. The add-on reads what SigFree saves (scripts/server.mjs, /api/webmail-signature) and, every time it
   does, tells SigFree it is alive, so the status here changes by itself after you load it in Chrome. */
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useSigfree } from '../../state/store'
import type { WebmailOptions } from '../../state/store'
import { Button, Icon, IconButton, Notice, Select, StatusLine, Toggle } from '../../components/ui'
import { api, errorText } from '../../lib/api'
import type { Webmail, WebmailRule, WebmailSites } from '../../lib/api'
import { copyText } from '../../lib/exporters'
import type { Profile } from '../../lib/storage'

const EXTENSIONS = 'chrome://extensions'
/** What the server uses when nothing was saved yet (defaultSites in scripts/server.mjs). */
const SITE_DEFAULTS: WebmailSites = { gmail: false, outlook: false, icloud: true }
const SITES: { key: keyof WebmailSites; label: string }[] = [
  { key: 'gmail', label: 'Add to Gmail' },
  { key: 'outlook', label: 'Add to Outlook' },
  { key: 'icloud', label: 'Add to iCloud.com' },
]
/** The server keeps up to 60 address rules, each address up to 254 letters. */
const MAX_RULES = 60
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function Step({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <li><div className="install-step"><span className="install-step-text">{children}</span>{action}</div></li>
}

/** A folder path that wraps after a slash, not in the middle of a folder name. */
function Path({ path }: { path: string }) {
  return <span className="install-path mono">{path.split('/').map((part, index) => <Fragment key={index}>{index ? <>/<wbr /></> : null}{part}</Fragment>)}</span>
}

function Waiting() {
  return <div className="install-wait" aria-busy="true"><Icon name="loaderCircle" /><span className="sr-only">Loading</span></div>
}

export default function Addon({ profile }: { profile: Profile }) {
  const { status, webmail, saveWebmailOptions, publishWebmail, workspace, settings, setSettings, notify } = useSigfree()

  // The app reads the add-on choices once, when it opens. If that did not work, they are read here,
  // again on each status check (a new status every few seconds) until they arrive.
  const [loaded, setLoaded] = useState<Webmail | null>(null)
  const saved = webmail ?? loaded
  useEffect(() => {
    if (webmail || loaded || !status) return
    let live = true
    api.webmail().then(next => { if (live) setLoaded(next) }).catch(() => { /* Tried again on the next status check. */ })
    return () => { live = false }
  }, [webmail, loaded, status])

  /* ---------- Saving ---------- */

  // A change shows at once. Saves go out one after another, each with every choice, so quick clicks never undo each other.
  const [pending, setPending] = useState<Partial<WebmailOptions>>({})
  const shown: WebmailOptions | null = saved
    ? { rules: saved.rules, sites: { ...SITE_DEFAULTS, ...saved.sites }, replies: saved.replies, defaultProfile: saved.defaultProfile, ...pending }
    : null
  const latest = useRef(shown)
  useLayoutEffect(() => { latest.current = shown })
  const queue = useRef<Promise<void>>(Promise.resolve())
  const inFlight = useRef(0)
  const change = (patch: (options: WebmailOptions) => Partial<WebmailOptions>) => {
    const base = latest.current
    if (!base) return
    const part = patch(base)
    const next = { ...base, ...part }
    latest.current = next
    setPending(old => ({ ...old, ...part }))
    inFlight.current += 1
    queue.current = queue.current
      .then(() => saveWebmailOptions(part))
      .catch(error => { notify(errorText(error), 'error') })
      .finally(() => { inFlight.current -= 1; if (!inFlight.current) setPending({}) })
  }

  /* ---------- Getting it into Chrome ---------- */

  const [publishing, setPublishing] = useState(false)
  const makeDefault = async () => {
    setPublishing(true)
    try { await publishWebmail(profile.id); notify(`${profile.label} is the default for the add-on.`) }
    catch (error) { notify(errorText(error), 'error') } finally { setPublishing(false) }
  }
  const [revealing, setRevealing] = useState(false)
  const reveal = async () => {
    setRevealing(true)
    try { await api.revealAddon(); notify('Opened in Finder.') } catch (error) { notify(errorText(error), 'error') } finally { setRevealing(false) }
  }
  // Chrome does not open chrome:// links from a web page, so the address is copied for the address bar.
  const copyAddress = async () => {
    if (await copyText(EXTENSIONS)) notify('Copied. Paste it into the Chrome address bar.')
    else notify(`Copy did not work. Type ${EXTENSIONS} into the Chrome address bar.`, 'error')
  }
  const copyButton = <Button small icon="copy" aria-label={`Copy ${EXTENSIONS}`} onClick={() => { void copyAddress() }}>Copy</Button>
  const goTo = <>In Chrome, go to <span className="mono">{EXTENSIONS}</span></>

  if (!status) return <Waiting />

  const addon = status.addon
  const seen = addon.lastSeen > 0
  const update = seen && Boolean(addon.latest) && addon.version !== addon.latest
  const profiles = workspace.profiles
  const fallback = shown && profiles.some(item => item.id === shown.defaultProfile) ? shown.defaultProfile : ''
  const choices = profiles.map(item => ({ value: item.id, label: item.label }))
  if (!fallback) {
    const id = shown?.defaultProfile || saved?.profile
    const label = id && saved?.signatures[id]?.label
    choices.unshift({ value: '', label: label || (saved?.html ? id || 'Default signature' : 'None') })
  }

  return <div className="install-addon">
    {!seen ? <StatusLine tone="idle">No check-in from Chrome yet</StatusLine>
      : update ? <StatusLine tone="warn">Update ready, version {addon.latest}</StatusLine>
        : <StatusLine tone="ok">Last seen: {new Date(addon.lastSeen).toLocaleDateString()}, version {addon.version || addon.latest}</StatusLine>}

    {!seen ? <ol className="install-steps">
      <Step action={<Button small kind="primary" icon="folderOpen" busy={revealing} onClick={() => { void reveal() }}>Show folder</Button>}>
        Open the add-on folder.
        {addon.folder ? <Path path={addon.folder} /> : null}
      </Step>
      <Step action={copyButton}>{goTo}</Step>
      <Step>Turn on Developer mode, click Load unpacked, and choose the folder.</Step>
      <Step>Leave Developer mode on.</Step>
    </ol> : update ? <ol className="install-steps">
      <Step action={copyButton}>{goTo}</Step>
      <Step>Click the reload arrow on SigFree.</Step>
    </ol> : null}

    {!settings.addonSync ? <Notice actions={<Button small kind="primary" onClick={() => setSettings({ addonSync: true })}>Turn on</Button>}>
      Changes are not sent to the add-on.
    </Notice> : null}

    {shown ? <>
      <div className="actions"><Button icon="check" kind="primary" busy={publishing} onClick={() => { void makeDefault() }}>Use this signature as default</Button></div>
      <div className="install-switches">
        {SITES.map(site => <div key={site.key}>
          <Toggle label={site.label} checked={shown.sites[site.key]} changed={shown.sites[site.key] !== SITE_DEFAULTS[site.key]}
            onChange={value => change(old => ({ sites: { ...old.sites, [site.key]: value } }))}
            onReset={() => change(old => ({ sites: { ...old.sites, [site.key]: SITE_DEFAULTS[site.key] } }))} />
          {/* The add-on swaps out Gmail's and Outlook's own signature, but iCloud.com keeps its own, so there would be two. */}
          {site.key === 'icloud' && shown.sites.icloud ? <p className="install-tip"><Icon name="info" size={14} />
            <span>Turn off Add a signature in iCloud Mail Settings, Composing, so emails do not get two.</span></p> : null}
        </div>)}
        <Toggle label="Add to replies and forwards" checked={shown.replies} changed={!shown.replies}
          onChange={replies => change(() => ({ replies }))} onReset={() => change(() => ({ replies: true }))} />
      </div>
      {profiles.length > 1 ? <>
        <Select label="Default signature" value={fallback} options={choices}
          onChange={defaultProfile => change(() => ({ defaultProfile }))} />
        <Rules rules={shown.rules} profiles={profiles} signatures={saved?.signatures ?? {}} fallback={fallback || workspace.active} onSave={rules => change(() => ({ rules }))} />
      </> : null}
    </> : <Waiting />}
  </div>
}

/** One address row. `saved` is the address this row last saved, kept on the add-on while a typo is being fixed. */
interface Draft { key: number; address: string; profile: string; error: string; saved: string }

const normal = (address: string) => address.trim().toLowerCase()

/**
 * Which signature each From address gets. A good row is saved when you leave the address field or pick a signature.
 * A row with a mistake stays here with its message, and is not saved, until it is fixed or removed.
 * Its last good address keeps working in the add-on meanwhile.
 * An address can still use a deleted signature, because the add-on keeps its own copy. That row names it.
 */
export function Rules({ rules, profiles, signatures, fallback, onSave }: { rules: WebmailRule[]; profiles: Profile[]; signatures: Webmail['signatures']; fallback: string; onSave: (rules: WebmailRule[]) => void }) {
  const titleId = useId()
  const known = (id: string) => profiles.some(item => item.id === id)
  // Until you change something, the rows follow what is saved. After that, your own rows lead.
  const [drafts, setDrafts] = useState<Draft[] | null>(null)
  const rows: Draft[] = drafts ?? rules.map((rule, index) => ({ key: index, address: rule.address, profile: rule.profile, error: '', saved: rule.address }))
  const nextKey = useRef(1000)
  const focusKey = useRef(-1)
  const field = (key: number) => (element: HTMLInputElement | null) => {
    if (element && focusKey.current === key) { focusKey.current = -1; element.focus() }
  }

  /** Checks every row and saves the good ones. `edited` is the row you just changed. */
  const commit = (list: Draft[], edited = -1) => {
    const taken = new Set<string>()
    const check = (row: Draft): Draft => {
      const address = normal(row.address)
      if (!address) return { ...row, address: '', error: '' }
      if (address.length > 254 || !EMAIL.test(address)) return { ...row, error: 'Type a full email address, like name@example.com.' }
      if (taken.has(address)) return { ...row, address, error: 'This address is already in the list.' }
      taken.add(address)
      return { ...row, address, error: '' }
    }
    // The row you just changed is checked last, so a repeated address is marked on that row, not on the one already there.
    const order = [...list.filter(row => row.key !== edited), ...list.filter(row => row.key === edited)]
    const results = new Map(order.map(row => [row.key, check(row)]))
    const checked = list.map(row => results.get(row.key) ?? row)
    const ok = (row: Draft) => Boolean(row.address) && !row.error
    const good: WebmailRule[] = []
    const kept = new Map<number, string>()
    for (const row of checked) {
      if (ok(row)) good.push({ address: row.address, profile: row.profile })
      // A row with a mistake keeps its last good address, unless another row uses that address now.
      else if (row.error && row.saved && !taken.has(row.saved)) {
        taken.add(row.saved)
        kept.set(row.key, row.saved)
        good.push({ address: row.saved, profile: row.profile })
      }
    }
    setDrafts(checked.map(row => ({ ...row, saved: ok(row) ? row.address : kept.get(row.key) ?? '' })))
    if (JSON.stringify(good) !== JSON.stringify(rules)) onSave(good)
  }

  // A new row starts with the email of a signature that has no row yet, so one click is often all it takes.
  const add = () => {
    const used = new Set(rows.map(row => normal(row.address)))
    const match = profiles.find(item => { const email = normal(item.data.email); return EMAIL.test(email) && !used.has(email) })
    const key = nextKey.current++
    focusKey.current = key
    if (match) commit([...rows, { key, address: normal(match.data.email), profile: match.id, error: '', saved: '' }], key)
    else setDrafts([...rows, { key, address: '', profile: fallback, error: '', saved: '' }])
  }
  const edit = (key: number, patch: Partial<Draft>) => rows.map(row => row.key === key ? { ...row, ...patch } : row)

  return <div className="install-rules" role="group" aria-labelledby={titleId}>
    <p className="row-label" id={titleId}>Signature for each address</p>
    {rows.map(row => {
      const name = row.address.trim() || 'this address'
      const errorId = `install-rule-error-${row.key}`
      return <div key={row.key} className={row.error ? 'install-rule has-error' : 'install-rule'}>
        <div className="install-rule-line">
          <input ref={field(row.key)} className="field" type="text" inputMode="email" autoCapitalize="none" autoComplete="off" spellCheck={false}
            aria-label="Email address" placeholder="name@example.com" maxLength={254} value={row.address}
            aria-invalid={row.error ? true : undefined} aria-describedby={row.error ? errorId : undefined}
            onChange={e => setDrafts(edit(row.key, { address: e.target.value, error: '' }))}
            onBlur={() => commit(rows, row.key)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit(rows, row.key) } }} />
          <span className="select"><select aria-label={`Signature for ${name}`} value={row.profile} onChange={e => commit(edit(row.key, { profile: e.target.value }), row.key)}>
            {profiles.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            {known(row.profile) ? null : <option value={row.profile}>{signatures[row.profile]?.label || 'Removed signature'}</option>}
          </select><Icon name="chevronDown" size={14} /></span>
          <IconButton icon="trash2" label={`Remove ${name}`} onClick={() => commit(rows.filter(item => item.key !== row.key))} />
        </div>
        {row.error ? <p className="row-error" id={errorId} role="alert">{row.error}</p> : null}
      </div>
    })}
    {rows.length < MAX_RULES ? <div><Button small icon="plus" onClick={add}>Add address</Button></div> : null}
  </div>
}
