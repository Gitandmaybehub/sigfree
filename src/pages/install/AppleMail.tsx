/* Apple Mail on this Mac: puts SigFree signatures straight into Mail, keeps them up to date,
   and picks the signature each Mail account uses. The server (scripts/mail-install.mjs) writes the files,
   quits and reopens Mail only when it has to, and writes the iCloud copy so your other Macs get it too. */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useSigfree } from '../../state/store'
import { Button, Icon, Notice, StatusLine } from '../../components/ui'
import { api, errorText } from '../../lib/api'
import type { MailAccount, MailInstallItem, MailInstallRequest, MailInstallResult, MailSignature } from '../../lib/api'
import { htmlHash, signatureHtml, withoutLocalPictures } from '../../lib/output'
import type { IconUrls } from '../../lib/icons'
import type { Profile, Workspace } from '../../lib/storage'
import './apple-mail.css'

type State = 'new' | 'current' | 'changed'
const STATES: Record<State, { text: string; tone: 'idle' | 'ok' | 'warn' }> = {
  new: { text: 'Not in Mail', tone: 'idle' },
  current: { text: 'Up to date', tone: 'ok' },
  changed: { text: 'Has changes', tone: 'warn' },
}

/** A newer server also lists the Mail signatures each account uses. Until then this is missing. */
type Account = MailAccount & { signatures?: string[] }

/** One press: the profiles that go into Mail, and the accounts that change. */
interface Job { key: string; ids: string[]; assign?: Record<string, string>; account?: { id: string; profile: string }; done: string; anyway: string }

type Shown = { kind: 'local'; job: Job; count: number } | { kind: 'quit'; request: MailInstallRequest; job: Job }

/** A profile's place in Mail: NEW, or the id of a Mail signature SigFree does not manage yet, which it takes over. */
const NEW = 'new'

/** The same cleaning scripts/mail-install.mjs does before writing, so this fingerprint matches the one the server reads back. */
const cleaned = (html: string) => withoutLocalPictures(html)
  .replace(/<script\b[\s\S]*?(<\/script\s*>|$)/gi, '')
  .replace(/<style\b[\s\S]*?(<\/style\s*>|$)/gi, '')
  .replace(/<[^>]+>/g, tag => tag.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ''))
  .replace(/\r\n?/g, '\n')

/** The name the signature gets in Mail. The server trims it the same way. */
const mailName = (profile: Profile) => profile.label.trim() || 'Signature'

/** Fingerprints already worked out, by the HTML they came from. Kept between visits, so the rows never blink. */
const hashCache = new Map<string, string>()

const localCount = (problems: { kind: string; profiles: string[] }[], ids: string[]) =>
  problems.filter(item => item.kind === 'local' && item.profiles.some(id => ids.includes(id))).length

/**
 * Where each profile that is not in Mail yet goes (`plan`, profile id to target).
 * Mail's list is matched by name, so a Mail signature with a profile's exact name always belongs to that profile (`reserved`).
 * His own choices come first. Then a Mail signature an account uses is taken over by default, by the profile with that
 * account's address, else the first free one, so the account keeps a signature without extra clicks.
 */
function planTargets(waiting: Profile[], loose: MailSignature[], accounts: Account[], chosen: Record<string, string>) {
  const sameName = new Map<string, string>()
  const reserved = new Map<string, string>()
  for (const profile of waiting) {
    const same = loose.find(item => item.name === mailName(profile) && !reserved.has(item.id))
    if (same) { sameName.set(profile.id, same.id); reserved.set(same.id, profile.id) }
  }
  // Each old signature an account uses has one default owner. Without the list of signatures
  // each account uses (an older server), every old signature counts as used.
  const known = accounts.some(account => Array.isArray(account.signatures))
  const defaults = new Map<string, string>()
  for (const item of loose) {
    if (reserved.has(item.id)) continue
    const users = accounts.filter(account => account.signatures?.includes(item.id))
    if (known && !users.length) continue
    const free = waiting.filter(profile => !sameName.has(profile.id) && !defaults.has(profile.id))
    const owner = free.find(profile => users.some(account => account.email === profile.data.email.trim().toLowerCase())) ?? free[0]
    if (owner) defaults.set(owner.id, item.id)
  }
  const looseIds = new Set(loose.map(item => item.id))
  const plan: Record<string, string> = {}
  const used = new Set<string>()
  const take = (profile: string, id: string) => { plan[profile] = id; used.add(id) }
  for (const profile of waiting) {
    const pick = chosen[profile.id]
    if (pick && pick !== NEW && looseIds.has(pick) && !used.has(pick) && (reserved.get(pick) ?? profile.id) === profile.id) take(profile.id, pick)
  }
  for (const profile of waiting) {
    if (plan[profile.id]) continue
    const own = sameName.get(profile.id)
    const fallback = defaults.get(profile.id)
    // A choice of an old signature that is gone counts as no choice.
    const pickedNew = chosen[profile.id] === NEW
    if (own && !used.has(own)) take(profile.id, own)
    else if (!pickedNew && fallback && !used.has(fallback)) take(profile.id, fallback)
    else plan[profile.id] = NEW
  }
  return { plan, reserved }
}

export default function AppleMail() {
  const { workspace, htmlFor, ensureIcons, icons, sizes, pictureProblems, fixPictures, status, refreshStatus, notify, confirm } = useSigfree()
  const mail = status?.mail ?? null
  const profiles = workspace.profiles
  const baseId = useId()

  const [, setHashed] = useState(0)
  const [hashFailed, setHashFailed] = useState(false)
  const [chosen, setChosen] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState('')
  const [picked, setPicked] = useState<Record<string, string>>({})
  const [shown, setShown] = useState<Shown | null>(null)
  const [resume, setResume] = useState<{ job: Job; from: Workspace } | null>(null)
  const running = useRef(false)
  const noticeRef = useRef<HTMLDivElement>(null)

  // Fingerprints of what each profile would put in Mail now, to compare with what Mail has.
  const htmlById = useMemo(() => new Map(profiles.map(profile => [profile.id, htmlFor(profile)])), [profiles, htmlFor])
  useEffect(() => {
    let live = true
    const missing = [...new Set(htmlById.values())].filter(html => !hashCache.has(html))
    if (!missing.length) return
    Promise.all(missing.map(html => htmlHash(cleaned(html)))).then(
      list => {
        if (hashCache.size > 40) hashCache.clear()
        missing.forEach((html, index) => hashCache.set(html, list[index]))
        if (live) setHashed(count => count + 1)
      },
      // Without fingerprints every signature in Mail shows Has changes, so Update still works.
      () => { if (live) setHashFailed(true) },
    )
    return () => { live = false }
  }, [htmlById])

  const byProfile = useMemo(() => new Map((mail?.signatures ?? []).filter(item => item.profile).map(item => [item.profile, item])), [mail])
  const loose = useMemo(() => (mail?.signatures ?? []).filter(item => !item.profile), [mail])
  const accounts: Account[] = mail?.accounts ?? []
  const waiting = profiles.filter(profile => !byProfile.has(profile.id))
  const { plan, reserved } = planTargets(waiting, loose, accounts, chosen)

  const stateOf = (profile: Profile): State | null => {
    const installed = byProfile.get(profile.id)
    if (!installed) return 'new'
    const hash = hashCache.get(htmlById.get(profile.id) ?? '') ?? (hashFailed ? '?' : undefined)
    if (hash === undefined) return null
    return installed.hash === hash && installed.name === mailName(profile) ? 'current' : 'changed'
  }

  // While Mail is locked or missing, coming back to this window checks again right away.
  const access = mail?.access
  useEffect(() => {
    if (!access || access === 'ok') return
    const onFocus = () => { void refreshStatus() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [access, refreshStatus])

  useEffect(() => { if (shown) noticeRef.current?.scrollIntoView({ block: 'nearest' }) }, [shown])

  async function guard(key: string, work: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(key)
    try { await work() } finally { running.current = false; setBusy(''); setPicked({}) }
  }

  const itemFor = (profile: Profile, iconList: IconUrls): MailInstallItem => {
    const target = byProfile.has(profile.id) ? NEW : plan[profile.id] ?? NEW
    // Built from the icon list ensureIcons returned: htmlFor still holds the list from before.
    const html = withoutLocalPictures(signatureHtml(profile, iconList, sizes))
    return { profile: profile.id, name: mailName(profile), html, ...(target === NEW ? {} : { replace: target }) }
  }

  async function send(request: MailInstallRequest, job: Job) {
    let message = ''
    let tone: 'info' | 'error' = 'info'
    let fresh = false
    try {
      let result: MailInstallResult = await api.installMail(request)
      if (!result.ok && 'needsRestart' in result) {
        void refreshStatus()
        const adding = result.notDone.filter(item => !byProfile.has(item.profile)).length
        const yes = await confirm({
          title: 'Restart Mail?',
          body: `Mail closes and opens again to ${adding > 1 ? 'add the signatures' : adding ? 'add the signature' : 'save this change'}. Finish any email you are writing first.`,
          confirm: 'Restart Mail',
        })
        if (!yes) return
        result = await api.installMail({ ...request, restart: true })
      }
      if (result.ok) message = job.done
      else if ('needsRestart' in result) { message = result.error; tone = 'error' }
      else if (result.code === 'quit') setShown({ kind: 'quit', request: { ...request, restart: true }, job })
      else {
        // No access or no folder: the fresh status shows the notice. A message only if the status disagrees.
        const next = await refreshStatus()
        fresh = true
        if (!next || next.mail.access === 'ok') { message = result.error; tone = 'error' }
      }
    } catch (error) {
      message = errorText(error); tone = 'error'
    } finally {
      if (!fresh) await refreshStatus()
    }
    if (message) notify(message, tone)
  }

  async function start(job: Job, checked = false, skipIcons = false) {
    if (running.current) return
    if (!checked) {
      const count = localCount(pictureProblems, job.ids)
      if (count) { setShown({ kind: 'local', job, count }); return }
    }
    const list = job.ids.map(id => profiles.find(profile => profile.id === id)).filter((profile): profile is Profile => Boolean(profile))
    await guard(job.key, async () => {
      setShown(null)
      if (job.account) setPicked({ [job.account.id]: job.account.profile })
      let iconList: IconUrls = icons
      if (list.length && !skipIcons) {
        try { iconList = await ensureIcons(list) } catch (error) {
          notify(errorText(error), 'error', { label: job.anyway, run: () => { void startRef.current(job, true, true) } })
          return
        }
      }
      await send({ signatures: list.map(profile => itemFor(profile, iconList)), ...(job.assign ? { assign: job.assign } : {}) }, job)
    })
  }
  // A button in a message runs later, so it reaches the newest start.
  const startRef = useRef(start)
  useEffect(() => { startRef.current = start })

  const fixFirst = (job: Job) => guard('fix', async () => {
    try {
      const result = await fixPictures()
      if (!result.uploaded && result.left) { notify('The pictures could not be fixed. Try again.', 'error'); return }
      setShown(null)
      setResume({ job, from: workspace })
    } catch (error) { notify(errorText(error), 'error') }
  })

  // After Fix first, the install goes on by itself once the fixed pictures are in the signatures.
  useEffect(() => {
    if (!resume || busy) return
    const left = localCount(pictureProblems, resume.job.ids)
    if (resume.from === workspace && left) return
    // oxlint-disable-next-line react/set-state-in-effect -- runs once, right after the fixed pictures arrive.
    setResume(null)
    if (left) notify('Some pictures could not be fixed. Try again.', 'error')
    else void startRef.current(resume.job, true)
  }, [resume, busy, workspace, pictureProblems, notify])

  const retry = (request: MailInstallRequest, job: Job) => guard('retry', async () => { setShown(null); await send(request, job) })

  const openSettings = () => guard('access', async () => {
    try { await api.openFullDiskAccess() } catch (error) { notify(errorText(error), 'error') }
  })

  if (!mail) return <div className="mail-loading" aria-busy="true"><Icon name="loaderCircle" /><span className="sr-only">Loading</span></div>

  if (mail.access === 'denied') return <div className="mail">
    <Notice actions={<Button kind="primary" icon="externalLink" busy={busy === 'access'} disabled={Boolean(busy)} onClick={() => { void openSettings() }}>Open settings</Button>}>
      <p>SigFree needs Full Disk Access to add signatures to Mail.</p>
      <ol className="mail-steps">
        <li>Press Open settings.</li>
        <li>Turn on “node” in the list.</li>
        <li>Come back here.</li>
      </ol>
    </Notice>
  </div>

  if (mail.access === 'missing') return <div className="mail"><Notice><p>Open Mail once, then come back.</p></Notice></div>

  const rows = profiles.map(profile => ({ profile, state: stateOf(profile) }))
  const needs = rows.filter(row => row.state === 'new' || row.state === 'changed')
  const allNew = needs.every(row => row.state === 'new')
  const allJob: Job = { key: 'all', ids: needs.map(row => row.profile.id), done: allNew ? 'Added to Mail' : 'Updated in Mail', anyway: allNew ? 'Add anyway' : 'Update anyway' }

  // The places a profile can go: a new signature, or any old one nobody else takes.
  const targetsFor = (profile: Profile) => {
    const others = new Set(Object.entries(plan).filter(([id, target]) => id !== profile.id && target !== NEW).map(([, target]) => target))
    const free = loose.filter(item => !others.has(item.id) && (reserved.get(item.id) ?? profile.id) === profile.id)
    const sameName = free.some(item => reserved.get(item.id) === profile.id)
    return [
      ...(sameName ? [] : [{ value: NEW, label: 'New signature in Mail' }]),
      ...free.map(item => ({ value: item.id, label: `Replaces “${item.name || 'Signature'}” in Mail` })),
    ]
  }

  // "None" keeps any signature made outside SigFree, so that one is named when the server says which it is.
  const accountChoices = (account: Account) => {
    const own = (account.signatures ?? []).map(id => loose.find(item => item.id === id)).filter((item): item is MailSignature => Boolean(item)).map(item => item.name || 'Signature')
    const gone = account.profile && !profiles.some(profile => profile.id === account.profile)
    return [
      { value: '', label: own.length ? own.map(name => `“${name}”`).join(', ') : 'None' },
      ...profiles.map(profile => ({ value: profile.id, label: profile.label })),
      ...(gone ? [{ value: account.profile, label: byProfile.get(account.profile)?.name || 'Removed signature' }] : []),
    ]
  }

  const assignAccount = (account: Account, value: string) => {
    const install = profiles.some(profile => profile.id === value) && !byProfile.has(value) ? [value] : []
    void start({
      key: `account:${account.id}`, ids: install, assign: Object.fromEntries(account.ids.map(id => [id, value])),
      account: { id: account.id, profile: value }, done: install.length ? 'Added to Mail' : 'Saved', anyway: 'Add anyway',
    })
  }

  return <div className="mail">
    {shown ? <div ref={noticeRef} className="mail-notice">
      {shown.kind === 'local'
        ? <Notice actions={<>
          <Button kind="primary" busy={busy === 'fix'} disabled={Boolean(busy)} onClick={() => { void fixFirst(shown.job) }}>Fix first</Button>
          <Button disabled={Boolean(busy)} onClick={() => { void start(shown.job, true) }}>{shown.job.anyway}</Button>
        </>}>
          <p>{shown.count === 1 ? '1 picture is saved only in this browser. Mail will not show it.' : `${shown.count} pictures are saved only in this browser. Mail will not show them.`}</p>
        </Notice>
        : <Notice tone="bad" actions={<Button kind="primary" busy={busy === 'retry'} disabled={Boolean(busy)} onClick={() => { void retry(shown.request, shown.job) }}>Try again</Button>}>
          <p>SigFree could not quit Mail. Quit Mail with Command Q, then press Try again.</p>
        </Notice>}
    </div> : null}

    <div className="mail-list">
      {rows.map(({ profile, state }) => {
        const key = `profile:${profile.id}`
        const targets = state === 'new' ? targetsFor(profile) : []
        const target = plan[profile.id] ?? NEW
        return <div key={profile.id} className="mail-row" aria-busy={busy === key || undefined}>
          <div className="mail-info">
            <span className="mail-name">{profile.label}</span>
            {state ? <StatusLine tone={STATES[state].tone}>{STATES[state].text}</StatusLine> : <span className="mail-wait" aria-hidden="true" />}
          </div>
          {state === 'new' || state === 'changed' ? <div className="mail-controls">
            {targets.length > 1
              ? <span className="select mail-target">
                <select aria-label={`Where ${profile.label} goes in Mail`} value={target} disabled={Boolean(busy)}
                  onChange={event => setChosen(old => ({ ...old, [profile.id]: event.target.value }))}>
                  {targets.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
                <Icon name="chevronDown" size={14} />
              </span>
              : targets.length === 1 && targets[0].value !== NEW ? <span className="mail-target-text">{targets[0].label}</span> : null}
            <Button className="mail-button" kind={needs.length > 1 ? 'secondary' : 'primary'} busy={busy === key} disabled={Boolean(busy)}
              onClick={() => { void start({ key, ids: [profile.id], done: state === 'new' ? 'Added to Mail' : 'Updated in Mail', anyway: state === 'new' ? 'Add anyway' : 'Update anyway' }) }}>
              {state === 'new' ? 'Add to Mail' : 'Update'}
            </Button>
          </div> : null}
        </div>
      })}
    </div>

    {needs.length > 1 ? <div className="mail-all">
      <Button kind="primary" busy={busy === 'all'} disabled={Boolean(busy)} onClick={() => { void start(allJob) }}>{allNew ? 'Add all' : 'Update all'}</Button>
    </div> : null}

    {accounts.length ? <div className="mail-accounts">
      <h3>Accounts</h3>
      {accounts.map((account, index) => {
        const id = `${baseId}-account-${index}`
        const key = `account:${account.id}`
        return <div key={account.id} className="mail-account">
          <label className="mail-email" htmlFor={id}>{account.email}</label>
          <span className="select mail-pick" aria-busy={busy === key || undefined}>
            <select id={id} value={picked[account.id] ?? account.profile} disabled={Boolean(busy)} onChange={event => assignAccount(account, event.target.value)}>
              {accountChoices(account).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
            <Icon name={busy === key ? 'loaderCircle' : 'chevronDown'} size={14} />
          </span>
        </div>
      })}
    </div> : null}
  </div>
}
