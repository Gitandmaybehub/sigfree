import type { Webmail, WebmailSignature } from './api'

type Options = Pick<Webmail, 'rules' | 'sites' | 'replies' | 'defaultProfile'>
export type ReadySignatures = Record<string, WebmailSignature>

/** Change just the selected profiles or choices. A legacy iCloud signature may not be the editor version. */
export function webmailUpdate(base: Webmail, options: Partial<Options>, changed: ReadySignatures, available: ReadySignatures): Omit<Webmail, 'updatedAt'> {
  const signatures = { ...base.signatures }
  const legacyId = base.profile || base.defaultProfile || 'default'
  if (base.html && !Object.hasOwn(signatures, legacyId)) {
    signatures[legacyId] = { label: available[legacyId]?.label || legacyId, html: base.html }
  }
  Object.assign(signatures, changed)
  const defaultProfile = options.defaultProfile ?? (base.defaultProfile || (base.html ? legacyId : ''))
  const rules = options.rules ?? base.rules
  // Assigning a profile in a rule or as the default is also a deliberate first install of that profile.
  for (const id of [options.defaultProfile, ...(options.rules ?? []).map(rule => rule.profile)]) {
    if (id && !Object.hasOwn(signatures, id) && Object.hasOwn(available, id)) signatures[id] = available[id]
  }
  const html = signatures[defaultProfile]?.html ?? base.html
  return { html, profile: defaultProfile, signatures, defaultProfile, rules, sites: options.sites ?? base.sites, replies: options.replies ?? base.replies }
}

/** Only auto-update a copy still matching what this editor started from. Never replace another tab's changes. */
export function editedPublished(before: ReadySignatures, after: ReadySignatures, saved: Webmail): ReadySignatures {
  const changes: ReadySignatures = {}
  for (const [id, next] of Object.entries(after)) {
    const previous = before[id], published = saved.signatures[id]
    if (!previous || !published || !next.html) continue
    if (published.html !== previous.html || (published.outlookHtml ?? published.html) !== (previous.outlookHtml ?? previous.html) || published.label !== previous.label) continue
    if (next.label !== previous.label || next.html !== previous.html || next.outlookHtml !== previous.outlookHtml) changes[id] = next
  }
  return changes
}
