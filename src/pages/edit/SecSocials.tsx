import { useId, useRef } from 'react'
import { Button, ColorField, IconButton, NumberField, Row, Segmented, StatusLine } from '../../components/ui'
import { useSigfree } from '../../state/store'
import { SOCIALS, parseSocialValue } from '../../lib/icons'
import type { SocialNetwork } from '../../lib/icons'
import type { IconShape } from '../../types'
import { SecLayoutNote } from './SecBits'
import { PICTURE_ACCEPT, joinSocial, splitSocial, useStorageTask } from './secShared'
import type { SecKit } from './secShared'
import './sections.css'

const PLACEHOLDERS: Record<string, string> = {
  x: 'x.com/yourname', linkedin: 'linkedin.com/in/yourname', instagram: 'instagram.com/yourname', facebook: 'facebook.com/yourpage',
  youtube: 'youtube.com/@yourname', tiktok: 'tiktok.com/@yourname', threads: 'threads.net/@yourname', google: 'g.page/r/yourcode/review',
  yelp: 'yelp.com/biz/yourbusiness', nextdoor: 'nextdoor.com/page/yourbusiness', whatsapp: 'wa.me/15551234567', github: 'github.com/yourname',
  calendly: 'calendly.com/yourname',
}

const SHAPES: readonly { value: IconShape; label: string }[] = [
  { value: 'square', label: 'Square' }, { value: 'rounded', label: 'Rounded' }, { value: 'circle', label: 'Circle' }, { value: 'plain', label: 'Plain' },
]

const COLOR_MODES: readonly { value: 'brand' | 'one'; label: string }[] = [{ value: 'brand', label: 'Brand colors' }, { value: 'one', label: 'One color' }]

/** The Social icons section: a link per network, your own icon pictures, and how the icons look. */
export default function SecSocials({ kit }: { kit: SecKit }) {
  const { style, sd, st, range, patchStyle } = kit
  const brand = style.iconColor === 'brand'
  const brandByDefault = sd.iconColor === 'brand'
  const anyLink = SOCIALS.some(network => parseSocialValue(network, kit.data.socials[network.key] ?? ''))
  return <>
    <IconStatus />
    {anyLink && style.template === 'minimalMono' ? <SecLayoutNote kit={kit} what="icons" text="Minimal Mono shows these links as words." /> : null}
    {SOCIALS.map(network => <SocialRow key={network.key} network={network} kit={kit} />)}
    <div className="grid-2">
      <NumberField label="Icon size" {...st('iconSize')} {...range('iconSize')} keywords="social big small" />
      <NumberField label="Space between icons" {...st('iconGap')} {...range('iconGap')} keywords="social gap spacing" />
    </div>
    <Segmented label="Icon shape" {...st('iconShape')} options={SHAPES} keywords="social square rounded circle plain" />
    <Segmented label="Icon color" value={brand ? 'brand' : 'one'} options={COLOR_MODES} keywords="social brand one color"
      onChange={mode => patchStyle({ iconColor: mode === 'brand' ? 'brand' : style.accent })}
      changed={brand !== brandByDefault} onReset={() => patchStyle({ iconColor: sd.iconColor })} />
    {brand ? null : <ColorField label="Color" value={style.iconColor} onChange={iconColor => patchStyle({ iconColor })} keywords="icon social"
      changed={!brandByDefault && style.iconColor.toLowerCase() !== sd.iconColor.toLowerCase()} onReset={() => patchStyle({ iconColor: sd.iconColor })} />}
  </>
}

/** A quiet line while icons are drawn. Icon problems show once, at the top of the page. */
function IconStatus() {
  const { iconPending } = useSigfree()
  return iconPending > 0 ? <StatusLine tone="idle">Making icons</StatusLine> : null
}

function SocialRow({ network, kit }: { network: SocialNetwork; kit: SecKit }) {
  const { uploadPicture, checks, settings } = useSigfree()
  const id = useId()
  const file = useRef<HTMLInputElement>(null)
  const task = useStorageTask()
  const raw = kit.data.socials[network.key] ?? ''
  const base = kit.dd.socials[network.key] ?? ''
  const { icon, link } = splitSocial(raw)
  const parsed = parseSocialValue(network, raw)
  // A link needs a real web address, like instagram.com/name. A single word is a typo.
  const looksRight = parsed ? new URL(parsed.profileUrl).hostname.includes('.') : false
  const error = link.trim() && !looksRight ? 'This link does not look right.' : icon && !link.trim() ? 'Add a link to show this icon.' : ''
  const large = Boolean(icon) && (checks[icon]?.bytes ?? 0) > settings.largePictureKb * 1024

  const upload = (picked: File | null | undefined) => {
    if (!picked) return
    void task.run(async () => {
      const url = await uploadPicture(picked)
      kit.setSocial(network.key, current => joinSocial(url, splitSocial(current).link))
    })
  }
  const choose = () => file.current?.click()

  return <Row label={network.label} htmlFor={id} changed={raw !== base} error={error} part={parsed ? 'icons' : undefined}
    onReset={() => { task.clear(); kit.setSocial(network.key, () => base) }} keywords={`social icon link profile ${network.domain}`}>
    <div className="sec-social">
      <input id={id} className="field" type="url" inputMode="url" value={link} placeholder={PLACEHOLDERS[network.key]} maxLength={500} spellCheck={false} autoComplete="off"
        onChange={event => { const typed = event.target.value; kit.setSocial(network.key, current => joinSocial(splitSocial(current).icon, typed)) }} />
      {icon && !task.busy ? <>
        <button type="button" className="sec-own-icon" aria-label={`Replace ${network.label} icon`} title={`Replace ${network.label} icon`} onClick={choose}><img src={icon} alt="" /></button>
        <IconButton icon="x" label={`Remove ${network.label} icon`} onClick={() => { task.clear(); kit.setSocial(network.key, current => splitSocial(current).link) }} />
      </> : <Button kind="quiet" icon="imagePlus" busy={task.busy} aria-label={`Use your own ${network.label} icon`} title={`Use your own ${network.label} icon`} onClick={choose} />}
      <input ref={file} type="file" accept={PICTURE_ACCEPT} hidden tabIndex={-1} aria-label={`${network.label} icon file`}
        onChange={event => { upload(event.target.files?.[0]); event.target.value = '' }} />
    </div>
    {task.error ? <div className="sec-problem">
      <p className="row-error" role="alert">{task.error}</p>
      {task.needsSetup ? <Button small kind="primary" busy={task.settingUp} onClick={() => void task.setUp()}>Set up</Button> : null}
    </div> : null}
    {!task.error && large ? <StatusLine tone="warn">Large picture: emails open slower.</StatusLine> : null}
  </Row>
}
