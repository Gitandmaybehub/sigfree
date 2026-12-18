/* Every picture in one signature: does it load in email apps, and how big is it. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSigfree } from '../../state/store'
import { Button, Icon, StatusLine } from '../../components/ui'
import { errorText } from '../../lib/api'
import { formatBytes, isLocalPicture } from '../../lib/output'
import type { Profile } from '../../lib/storage'
import { pictureCount, pictureList } from './util'
import type { Fixer } from './util'

type Tone = 'ok' | 'warn' | 'bad' | 'idle'

/** A small look at the picture. A link that does not load shows a crossed-out picture instead. */
function Thumb({ url }: { url: string }) {
  const [failed, setFailed] = useState('')
  if (failed === url) return <span className="install-thumb is-off"><Icon name="imageOff" size={18} /></span>
  // No lazy loading: online pictures are already loaded by the preview, and pictures saved in this browser cost nothing.
  return <span className="install-thumb"><img src={url} alt="" width={36} height={36} decoding="async" onError={() => setFailed(url)} /></span>
}

export default function Pictures({ profile, fixer }: { profile: Profile; fixer: Fixer }) {
  const { icons, checks, checking, checkPictures, pictureProblems, settings, notify, setActive, go } = useSigfree()
  const items = useMemo(() => pictureList(profile, icons), [profile, icons])
  const online = items.filter(item => item.url.startsWith('https://'))
  const problems = pictureProblems.filter(item => item.profiles.includes(profile.id)).length
  const limit = settings.largePictureKb

  // With checks on in Settings, the app checks new pictures by itself, but not SigFree's own icons.
  // Whatever this list shows without an answer yet is checked here, once, so nothing stays "Not checked".
  const tried = useRef(new Set<string>())
  const unchecked = online.filter(item => !checks[item.url]).map(item => item.url).join('\n')
  useEffect(() => {
    if (!settings.checkPictures || !unchecked || checking) return
    const urls = unchecked.split('\n').filter(url => !tried.current.has(url))
    if (!urls.length) return
    const timer = window.setTimeout(() => {
      urls.forEach(url => tried.current.add(url))
      checkPictures(urls).catch(() => { /* Check pictures tries again. */ })
    }, 1500)
    return () => window.clearTimeout(timer)
  }, [unchecked, settings.checkPictures, checking, checkPictures])

  const check = async () => {
    try {
      const results = await checkPictures(online.map(item => item.url))
      const bad = online.filter(item => results[item.url] && !results[item.url].ok).length
      if (bad) notify(bad === 1 ? '1 picture does not load.' : `${bad} pictures do not load.`, 'error')
      else notify(online.length === 1 ? 'The picture loads.' : `All ${pictureCount(online.length)} load.`)
    } catch (error) { notify(errorText(error), 'error') }
  }

  // A picture with a problem gets a button that opens it in the editor, on this signature.
  const change = (section: string) => { setActive(profile.id); go('edit', section) }

  if (!items.length) return <p className="install-none">No pictures.</p>

  return <div className="install-pics">
    <ul className="install-pictures">
      {items.map(item => {
        const result = checks[item.url]
        const big = Boolean(result?.ok && result.bytes > limit * 1024)
        let tone: Tone = 'idle', text = checking ? 'Checking' : 'Not checked'
        if (isLocalPicture(item.url)) { tone = 'bad'; text = 'Saved only in this browser' }
        else if (!item.url.startsWith('https://')) { tone = 'bad'; text = 'Only https links work in email apps.' }
        else if (result && !result.ok) { tone = 'bad'; text = result.error || 'This picture does not load.' }
        else if (result) { tone = big ? 'warn' : 'ok'; text = big ? `Over ${limit} KB, may load slowly` : 'Works' }
        return <li key={item.url} className="install-picture">
          <Thumb url={item.url} />
          <div className="install-picture-info">
            <span className="install-picture-name">{item.name}</span>
            <StatusLine tone={tone}>{text}</StatusLine>
          </div>
          <div className="install-picture-end">
            {result?.ok && result.bytes > 0 ? <span className={big ? 'install-size is-big' : 'install-size'}>{formatBytes(result.bytes)}</span> : null}
            {tone === 'bad' && item.section && !item.drawn ? <Button small kind="quiet" onClick={() => change(item.section)}>Change</Button> : null}
          </div>
        </li>
      })}
    </ul>
    <div className="actions">
      {online.length ? <Button icon="refreshCw" busy={checking} onClick={() => { void check() }}>Check pictures</Button> : null}
      {problems ? <Button kind="primary" icon="wand" busy={fixer.fixing} onClick={() => { void fixer.fix() }}>Fix</Button> : null}
    </div>
  </div>
}
