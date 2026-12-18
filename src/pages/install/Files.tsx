/* The signature as a file, as HTML code, or as plain text, for anything the other routes do not cover. */
import { useState } from 'react'
import { useSigfree } from '../../state/store'
import { Button } from '../../components/ui'
import { copyText, downloadFile, wrapDocument } from '../../lib/exporters'
import type { Profile } from '../../lib/storage'
import { fileName, plainText } from './util'

export default function Files({ profile, html, waiting }: { profile: Profile; html: string; waiting: boolean }) {
  const { notify } = useSigfree()
  const [busy, setBusy] = useState<'' | 'code' | 'text'>('')

  const download = () => {
    const name = fileName(profile.label)
    downloadFile(name, wrapDocument(html))
    notify(`Downloaded ${name}.`)
  }
  const copy = async (kind: 'code' | 'text') => {
    setBusy(kind)
    try {
      const ok = await copyText(kind === 'code' ? html : plainText(profile))
      if (ok) notify(kind === 'code' ? 'HTML code copied.' : 'Text copied.')
      else notify('Copy did not work. Try again.', 'error')
    } finally { setBusy('') }
  }

  return <div className="install-files">
    <Button icon="fileDown" busy={waiting} onClick={download}>Download HTML file</Button>
    <Button icon="fileCode" busy={waiting || busy === 'code'} onClick={() => { void copy('code') }}>Copy HTML code</Button>
    <Button icon="copy" busy={busy === 'text'} onClick={() => { void copy('text') }}>Copy plain text</Button>
  </div>
}
