import { useEffect, useState } from 'react'
import { Button, StatusLine, Toggle, pickFile } from '../../components/ui'
import { useSigfree } from '../../state/store'
import { api, errorText } from '../../lib/api'
import type { BackupEntry } from '../../lib/api'
import { downloadFile } from '../../lib/exporters'
import { formatBytes, formatWhen } from '../../lib/output'
import { parseSavedState } from '../../lib/storage'
import { BlockRow, FindRow, Note, ValueRow } from './fields'
import Group from './Group'
import { useSettingKit } from './useSettingKit'
import { GROUP_KEYS, backupError, dateFromName, localDate } from './util'

const LARGEST_FILE = 10 * 1024 * 1024
const FIRST_COPIES = 5

export default function BackupsGroup() {
  const { snapshot, importBackup, restoreMacBackup, serverSavedAt, confirm, notify, status } = useSigfree()
  const kit = useSettingKit()
  const { settings, set, changed, reset } = kit
  const [loadError, setLoadError] = useState('')
  const [loading, setLoading] = useState(false)

  const save = () => {
    try {
      downloadFile(`sigfree-backup-${localDate()}.json`, JSON.stringify(snapshot()), 'application/json')
      notify('Backup file saved.')
    } catch (error) { notify(errorText(error, 'The backup file could not be saved. Try again.'), 'error') }
  }

  const load = async () => {
    setLoadError('')
    const file = await pickFile('application/json,.json')
    if (!file) return
    setLoading(true)
    try {
      if (file.size > LARGEST_FILE) throw new Error('This file is too large to be a SigFree backup.')
      let raw: unknown
      try { raw = JSON.parse(await file.text()) } catch { throw new Error('This file is not a SigFree backup.') }
      const parsed = parseSavedState(raw)
      if (parsed.kind === 'all' && !await confirm({ title: 'Replace your signatures with this backup?', confirm: 'Replace', danger: true })) return
      const before = snapshot()
      const message = importBackup(raw)
      notify(message, 'info', parsed.kind === 'all' ? { label: 'Undo', run: () => { importBackup(before) } } : undefined)
    } catch (error) { setLoadError(backupError(error)) } finally { setLoading(false) }
  }

  return <Group id="backups" changed={kit.groupChanged(GROUP_KEYS.backups)} onReset={() => kit.resetGroup('Backups', GROUP_KEYS.backups)}>
    <FindRow words="backup file save load download open restore export import json" className="set-buttons">
      <div className="actions">
        <Button icon="download" onClick={save}>Save backup file</Button>
        <Button icon="upload" busy={loading} onClick={() => { void load() }}>Load backup file</Button>
      </div>
    </FindRow>
    {loadError ? <FindRow words="backup file load error"><Note tone="bad">{loadError}</Note></FindRow> : null}
    <Toggle label="Keep a copy on this Mac" keywords="backup mac server copy save daily" checked={settings.serverBackup}
      onChange={value => set('serverBackup', value)} changed={changed('serverBackup')} onReset={reset('serverBackup')} />
    <ValueRow label="Last saved on this Mac" words="backup copy mac time date when">{serverSavedAt ? formatWhen(serverSavedAt) : 'Not yet'}</ValueRow>
    <MacCopies savedAt={serverSavedAt} answering={Boolean(status)} onRestore={async entry => {
      if (!await confirm({ title: `Replace your signatures with the copy from ${copyWhen(entry)}?`, confirm: 'Restore', danger: true })) return
      const before = snapshot()
      try {
        const message = await restoreMacBackup(entry.name)
        notify(message, 'info', { label: 'Undo', run: () => { importBackup(before) } })
      } catch (error) { notify(errorText(error), 'error') }
    }} />
  </Group>
}

const copyWhen = (entry: BackupEntry) => (entry.savedAt ? formatWhen(entry.savedAt) : dateFromName(entry.name))

/** The daily copies the Mac keeps, newest first. The list reloads after each save, so today's copy shows up. */
function MacCopies({ savedAt, answering, onRestore }: { savedAt: number; answering: boolean; onRestore: (entry: BackupEntry) => Promise<void> }) {
  const [list, setList] = useState<BackupEntry[] | null>(null)
  const [error, setError] = useState('')
  const [all, setAll] = useState(false)
  const [busy, setBusy] = useState('')
  useEffect(() => {
    let cancelled = false
    api.backups().then(next => { if (!cancelled) { setList(next); setError('') } }, problem => { if (!cancelled) setError(errorText(problem)) })
    return () => { cancelled = true }
  }, [savedAt, answering])

  const shown = list ? (all ? list : list.slice(0, FIRST_COPIES)) : []
  return <BlockRow label="Daily copies on this Mac" words="backup copies restore mac daily history old">
    {error && !list ? <StatusLine tone="bad">{error}</StatusLine>
      : !list ? <StatusLine tone="idle">Checking</StatusLine>
      : !list.length ? <p className="muted">None yet</p>
      : <ul className="set-copies">
        {shown.map(entry => <li key={entry.name} className="set-copy">
          <span className="set-copy-when">{copyWhen(entry)}</span>
          <span className="set-copy-size">{formatBytes(entry.bytes)}</span>
          <Button small icon="history" busy={busy === entry.name} disabled={Boolean(busy) && busy !== entry.name}
            aria-label={`Restore the copy from ${copyWhen(entry)}`}
            onClick={async () => { setBusy(entry.name); try { await onRestore(entry) } finally { setBusy('') } }}>Restore</Button>
        </li>)}
      </ul>}
    {list && list.length > FIRST_COPIES ? <Button small kind="quiet" icon={all ? 'chevronUp' : 'chevronDown'} className="set-more" onClick={() => setAll(value => !value)}>
      {all ? 'Show fewer' : `Show ${list.length - FIRST_COPIES} more`}
    </Button> : null}
  </BlockRow>
}
