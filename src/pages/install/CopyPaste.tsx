/* Copy and paste, for mail apps the add-on cannot reach. One button copies the signature the way that app takes it,
   then a few steps say where to paste. Steps checked on the apps' own help pages, November 2026
   (docs/research/mail-clients-2026-11.md). */
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { useSigfree } from '../../state/store'
import type { Profile } from '../../lib/storage'
import { Button, Icon, Segmented, StatusLine } from '../../components/ui'
import { copyRich, copyText } from '../../lib/exporters'
import { plainText, remember, remembered, useEvenColumns, withoutLocalPictures } from './util'

type App = 'gmail' | 'outlook' | 'outlookPhone' | 'iphone' | 'icloud' | 'other'

const APPS: { value: App; label: string }[] = [
  { value: 'gmail', label: 'Gmail' },
  { value: 'outlook', label: 'Outlook' },
  { value: 'outlookPhone', label: 'Outlook phone' },
  { value: 'iphone', label: 'iPhone Mail' },
  { value: 'icloud', label: 'iCloud.com text' },
  { value: 'other', label: 'Other' },
]
const APP_KEY = 'sigfree.install-app.v1'

function Help({ url, children }: { url: string; children: ReactNode }) {
  return <a className="install-help" href={url} target="_blank" rel="noopener noreferrer">{children}<Icon name="externalLink" size={13} /></a>
}

/** Opens the add-on part of this page, even when the address already points there. */
function AddonLink({ children }: { children: ReactNode }) {
  const { go } = useSigfree()
  return <a href="#install/addon" onClick={event => { event.preventDefault(); go('install', 'addon') }}>{children}</a>
}

/** Universal Clipboard: what Apple says both devices need (support.apple.com/guide/mac-help/mchl70368996). */
const TO_PHONE = 'Click Copy signature. Your iPhone can paste it for a short time when both use the same Apple Account, with Wi-Fi, Bluetooth and Handoff on.'

interface Guide {
  steps: ReactNode[]
  /** Other apps are a list of separate apps, not steps in order. */
  list?: boolean
  tip?: ReactNode
  help?: { label: string; url: string }
  /** The message after a copy. */
  done: string
}

const GUIDES: Record<App, Guide> = {
  gmail: {
    steps: [
      'In Gmail on a computer, click Settings, then See all settings.',
      'Under Signature, click Create new, name it, and paste.',
      'Under Signature defaults, pick it for new emails and for replies.',
      'Click Save Changes at the bottom.',
      'In the Gmail phone app, turn off Mobile signature in Settings, so the app uses this one too.',
    ],
    help: { label: 'Gmail help', url: 'https://support.google.com/mail/answer/8395' },
    done: 'Copied. Paste it into Gmail.',
  },
  outlook: {
    steps: [
      'On the web or in new Outlook, open Settings, Accounts, Signatures, then click Add signature.',
      'In Outlook for Mac, open the Outlook menu, Settings, Signatures, then click the plus button.',
      'Name it and paste.',
      'Pick it for new messages and for replies and forwards. Click Save, or close the window on a Mac.',
      'Use Outlook on the web and the Outlook app? Add it in both.',
    ],
    help: { label: 'Outlook help', url: 'https://support.microsoft.com/en-us/outlook/mail/how-to-add-and-change-an-email-signature-in-outlook' },
    done: 'Copied. Paste it into Outlook.',
  },
  outlookPhone: {
    steps: [
      TO_PHONE,
      'In the Outlook app, open Settings. Under Mail, tap Signature.',
      'Turn on Per Account Signature if you have more than one account.',
      'Delete the old text and paste.',
    ],
    tip: 'Outlook on the phone can drop pictures. The text and links stay.',
    help: { label: 'Outlook help', url: 'https://support.microsoft.com/en-us/outlook/can-i-change-my-email-signature' },
    done: 'Copied. Paste it on your iPhone now.',
  },
  iphone: {
    steps: [
      TO_PHONE,
      'On your iPhone, open Settings, Apps, Mail, Signature. Tap Per Account if you have more than one account.',
      'Delete the old text and paste.',
      'Right away, shake the iPhone and tap Undo, or swipe left with three fingers. The colors and pictures come back.',
      'Send yourself a test email.',
    ],
    help: { label: 'iPhone help', url: 'https://support.apple.com/guide/iphone/change-mail-settings-iph80dabb18b/ios' },
    done: 'Copied. Paste it on your iPhone now.',
  },
  icloud: {
    steps: [
      <>Go to <a href="https://www.icloud.com/mail" target="_blank" rel="noopener noreferrer">icloud.com/mail</a>.</>,
      'Click the Settings button at the top of the mailbox list, then Settings.',
      'Click Composing, scroll down, tick Add a signature, and paste.',
    ],
    tip: <>The <AddonLink>Chrome add-on</AddonLink> adds the full signature with pictures. If you use it, skip these steps.</>,
    help: { label: 'iCloud help', url: 'https://support.apple.com/guide/icloud/create-an-email-signature-mm6b1a3290/icloud' },
    done: 'Copied as text. Paste it into iCloud.com.',
  },
  other: {
    list: true,
    steps: [
      <><Help url="https://help.yahoo.com/kb/SLN36697.html">Yahoo Mail</Help> More options, Settings, Writing email. Turn on the signature and paste.</>,
      <><Help url="https://sparkmailapp.com/help/sending-emails/manage-email-signatures">Spark</Help> Settings, Composer, Signatures, Create Signature. Click HTML, paste from Copy HTML code, and click Save.</>,
      <><Help url="https://support.mozilla.org/en-US/kb/signatures">Thunderbird</Help> Account Settings, tick Use HTML, then paste from Copy HTML code.</>,
      <><Help url="https://help.superhuman.com/hc/en-us/articles/46005771841933-Signatures">Superhuman</Help> Uses your Gmail signature.</>,
      'Any other app: find Signature in its settings and paste.',
    ],
    done: 'Copied. Paste it into your mail app.',
  },
}

export default function CopyPaste({ profile, html, waiting }: { profile: Profile; html: string; waiting: boolean }) {
  const { htmlFor, settings, notify } = useSigfree()
  const [app, setAppState] = useState<App>(() => remembered(APP_KEY, APPS.map(item => item.value), 'gmail'))
  const setApp = (next: App) => { setAppState(next); remember(APP_KEY, next) }
  const guide = GUIDES[app]
  // Outlook puts its own font in when the first font is missing, so Outlook gets Arial first.
  const outlook = app === 'outlook' || app === 'outlookPhone'
  const outlookHtml = useMemo(() => outlook ? withoutLocalPictures(htmlFor(profile, { safeFonts: true })) : '', [outlook, htmlFor, profile])
  const [busy, setBusy] = useState<'' | 'copy' | 'code'>('')
  const appsRef = useEvenColumns<HTMLDivElement>()

  const copy = async () => {
    setBusy('copy')
    try {
      if (app === 'icloud') {
        if (await copyText(plainText(profile))) notify(guide.done)
        else notify('Copy did not work. Try again.', 'error')
        return
      }
      const result = await copyRich(outlook ? outlookHtml : html, plainText(profile))
      if (result.rich) notify(guide.done)
      else if (result.ok) notify('Only the text was copied.', 'error')
      else notify('Copy did not work. Try again.', 'error')
    } finally { setBusy('') }
  }

  const copyCode = async () => {
    setBusy('code')
    try {
      if (await copyText(html)) notify('HTML code copied.')
      else notify('Copy did not work. Try again.', 'error')
    } finally { setBusy('') }
  }

  const count = html.length
  const over = count > settings.gmailLimit
  const Steps = guide.list ? 'ul' : 'ol'

  return <div className="install-copy">
    <div className="install-even" ref={appsRef}><Segmented label="Mail app" hideLabel value={app} options={APPS} onChange={setApp} /></div>
    <div className="install-copy-bar">
      <Button kind="primary" icon="copy" busy={busy === 'copy' || (waiting && app !== 'icloud')} onClick={() => { void copy() }}>Copy signature</Button>
      {app === 'other' ? <Button icon="fileCode" busy={busy === 'code' || waiting} onClick={() => { void copyCode() }}>Copy HTML code</Button> : null}
      {app === 'gmail' ? <StatusLine tone={over ? 'bad' : 'ok'}>{count.toLocaleString('en-US')} of {settings.gmailLimit.toLocaleString('en-US')} characters</StatusLine> : null}
    </div>
    {app === 'gmail' && over ? <p className="install-over" role="alert">Too long for Gmail. Take out the banner, the small print or some icons.</p> : null}
    <Steps className={guide.list ? 'install-steps install-list' : 'install-steps'}>
      {guide.steps.map((step, index) => <li key={index}>{step}</li>)}
    </Steps>
    {guide.tip ? <p className="install-tip"><Icon name="info" size={14} /><span>{guide.tip}</span></p> : null}
    {guide.help ? <Help url={guide.help.url}>{guide.help.label}</Help> : null}
  </div>
}
