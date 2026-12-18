import { useEffect, useId, useRef, useState } from 'react'
import { Button, NumberField, Row, Segmented, StatusLine } from '../../components/ui'
import { useSigfree } from '../../state/store'
import { api, errorText } from '../../lib/api'
import type { ServerSettings } from '../../lib/api'
import { FindRow, Note } from './fields'
import Group from './Group'
import { REPO, SERVER_DEFAULTS, cleanRepo } from './util'

const HOSTS = [
  { value: 'jsdelivr', label: 'jsDelivr (faster)' },
  { value: 'github', label: 'GitHub' },
] as const

type Save = (patch: Partial<ServerSettings>) => Promise<string>

export default function StorageGroup() {
  const { serverSettings, saveServerSettings, setupStorage, status, offline, notify } = useSigfree()
  // The store reads these once when SigFree opens. If SigFree on the Mac was not answering then, read them here.
  const [fallback, setFallback] = useState<ServerSettings | null>(null)
  const answering = Boolean(status)
  useEffect(() => {
    if (serverSettings || !answering) return
    let cancelled = false
    api.settings().then(next => { if (!cancelled) setFallback(next) }, () => {})
    return () => { cancelled = true }
  }, [serverSettings, answering])
  const server = serverSettings ?? fallback

  const storage = status?.storage
  const ready = Boolean(storage?.ok)
  const [busy, setBusy] = useState(false)
  const [setupError, setSetupError] = useState('')

  const setup = async () => {
    setBusy(true); setSetupError('')
    try {
      await setupStorage()
      notify('Picture storage is ready.')
    } catch (error) { setSetupError(errorText(error)) } finally { setBusy(false) }
  }

  const save: Save = async patch => {
    try { await saveServerSettings(patch); return '' } catch (error) { return errorText(error) }
  }

  const changed = server ? (Object.keys(SERVER_DEFAULTS) as (keyof ServerSettings)[]).some(key => server[key] !== SERVER_DEFAULTS[key]) : false
  const resetAll = async () => {
    if (!server) return
    const before = { ...server }
    const problem = await save(SERVER_DEFAULTS)
    if (problem) { notify(problem, 'error'); return }
    notify('Picture storage reset.', 'info', { label: 'Undo', run: () => { void save(before).then(text => { if (text) notify(text, 'error') }) } })
  }

  const fixable = Boolean(storage && ((storage.exists && !storage.public) || (!storage.login && storage.error)))
  let line = <StatusLine tone="idle">Checking</StatusLine>
  if (!storage && offline) line = <StatusLine tone="bad">{offline}</StatusLine>
  else if (storage?.ok) line = <StatusLine tone="ok"><span className="set-wrap">Ready: {storage.repo}</span></StatusLine>
  else if (storage?.error) line = <StatusLine tone="bad"><span className="set-wrap">{storage.error}</span></StatusLine>
  else if (storage) line = <StatusLine tone="warn">Not set up</StatusLine>

  return <Group id="storage" changed={changed} onReset={() => { void resetAll() }}>
    <FindRow words="picture storage github status ready set up" className="set-status">
      {line}
      {storage && !ready ? <Button kind="primary" icon={fixable ? 'refreshCw' : 'cloud'} busy={busy} onClick={() => { void setup() }}>{fixable ? 'Check again' : 'Set up'}</Button> : null}
    </FindRow>
    {setupError && !ready ? <FindRow words="picture storage github set up error"><Note tone="bad">{setupError}</Note></FindRow> : null}
    {server ? <>
      <RepoField value={server.storageRepo} login={storage?.login || 'you'} onSave={save} />
      <HostRow value={server.imageHost} onSave={save} />
      <SizeRow value={server.maxImagePx} onSave={save} />
    </> : null}
    <FindRow words="picture storage public private links who can see privacy">
      <Note tone="info" icon="eye">Anyone with a picture link can see that picture. Upload only pictures meant for emails.</Note>
    </FindRow>
  </Group>
}

/** The storage name saves when the box loses focus or on Enter. Escape puts the saved name back. */
function RepoField({ value, login, onSave }: { value: string; login: string; onSave: Save }) {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const example = `${login}/sigfree-pictures`

  const commit = async (raw: string) => {
    const next = cleanRepo(raw)
    if (next === value) { setDraft(null); setError(''); return }
    if (next && !REPO.test(next)) { setError(`Write it as owner/name, for example ${example}.`); return }
    setSaving(true)
    const problem = await onSave({ storageRepo: next })
    setSaving(false)
    if (problem) setError(problem)
    else { setDraft(null); setError('') }
  }

  const resetName = async () => {
    setDraft(null); setError('')
    setError(await onSave({ storageRepo: SERVER_DEFAULTS.storageRepo }))
  }

  return <Row label="Storage name" htmlFor={id} changed={value !== SERVER_DEFAULTS.storageRepo} onReset={() => { void resetName() }}
    error={error} keywords="picture storage github repo repository owner">
    <input id={id} className="field mono" value={draft ?? value} placeholder={example} maxLength={140} spellCheck={false} autoComplete="off" autoCapitalize="off"
      aria-invalid={error ? true : undefined} aria-busy={saving || undefined}
      onChange={e => { setDraft(e.target.value); if (error) setError('') }}
      onBlur={e => { void commit(e.target.value) }}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); void commit(e.currentTarget.value) }
        else if (e.key === 'Escape' && (draft !== null || error)) { e.stopPropagation(); setDraft(null); setError('') }
      }} />
  </Row>
}

/** The new choice shows at once while the Mac saves it. */
function HostRow({ value, onSave }: { value: ServerSettings['imageHost']; onSave: Save }) {
  const { notify } = useSigfree()
  const [pending, setPending] = useState<ServerSettings['imageHost'] | null>(null)
  const choose = async (next: ServerSettings['imageHost']) => {
    if (next === value) return
    setPending(next)
    const problem = await onSave({ imageHost: next })
    setPending(null)
    if (problem) notify(problem, 'error')
  }
  return <Segmented label="Picture links" keywords="jsdelivr github faster links pictures" value={pending ?? value} options={HOSTS}
    onChange={next => { void choose(next) }} changed={(pending ?? value) !== SERVER_DEFAULTS.imageHost} onReset={() => { void choose(SERVER_DEFAULTS.imageHost) }} />
}

/** Saves half a second after the slider stops, so one drag sends one change. A change still waiting is sent when the page closes. */
function SizeRow({ value, onSave }: { value: number; onSave: Save }) {
  const { notify } = useSigfree()
  const [draft, setDraft] = useState<number | null>(null)
  const timer = useRef(0)
  const waiting = useRef<number | null>(null)
  const saveRef = useRef(onSave)
  useEffect(() => { saveRef.current = onSave }, [onSave])
  useEffect(() => () => {
    window.clearTimeout(timer.current)
    if (waiting.current !== null) void saveRef.current({ maxImagePx: waiting.current })
  }, [])
  const change = (next: number) => {
    setDraft(next)
    waiting.current = next
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(async () => {
      waiting.current = null
      const problem = await saveRef.current({ maxImagePx: next })
      setDraft(current => (current === next ? null : current))
      if (problem) notify(problem, 'error')
    }, 500)
  }
  const shown = draft ?? value
  return <NumberField label="Largest picture side" keywords="picture size pixels resize upload photo" value={shown} min={160} max={960} step={10} unit="px"
    onChange={change} changed={shown !== SERVER_DEFAULTS.maxImagePx} onReset={() => change(SERVER_DEFAULTS.maxImagePx)} />
}
