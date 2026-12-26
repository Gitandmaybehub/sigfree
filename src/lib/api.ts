/** Talks to the SigFree server on this Mac (scripts/server.mjs). Every write carries the header the server asks for. */

export class ApiError extends Error {
  status: number
  /** 'storage' means picture storage is missing or private. Other codes come from Mail installs. */
  code: string
  data: Record<string, unknown>
  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message)
    this.status = status
    this.code = typeof data.code === 'string' ? data.code : ''
    this.data = data
  }
}

const OFFLINE = 'SigFree is not answering on this Mac. It restarts by itself; try again in a few seconds.'

async function call<T>(path: string, init: RequestInit & { timeout?: number } = {}): Promise<T> {
  const { timeout = 30000, headers, ...rest } = init
  const write = rest.method && rest.method !== 'GET'
  let response: Response
  try {
    response = await fetch(path, {
      ...rest,
      cache: 'no-store',
      headers: { ...(write ? { 'X-Sigfree-Upload': '1' } : {}), ...(typeof rest.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...headers },
      signal: AbortSignal.timeout(timeout),
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') throw new ApiError('SigFree took too long to answer. Try again.', 0)
    throw new ApiError(OFFLINE, 0)
  }
  const data = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok) throw new ApiError(typeof data.error === 'string' ? data.error : `SigFree answered with error ${response.status}.`, response.status, data)
  return data as T
}

const json = (method: string, body: unknown, timeout?: number) => ({ method, body: JSON.stringify(body), timeout })

/* ---------- Shapes the server sends ---------- */

export interface StorageStatus { repo: string; ok: boolean; exists: boolean; public: boolean; login: string; error: string }
export interface MailAccount { id: string; email: string; ids: string[]; profile: string; signatures?: string[] }
export interface MailSignature { id: string; name: string; profile: string; hash: string }
export interface MailStatus {
  available: boolean
  access: 'ok' | 'denied' | 'missing'
  running: boolean
  accounts: MailAccount[]
  signatures: MailSignature[]
}
export interface ServerStatus {
  version: string
  storage: StorageStatus
  mail: MailStatus
  /** `latest` is the version in the add-on folder; `version` is the one Chrome runs. */
  addon: { lastSeen: number; version: string; latest: string; folder: string }
  state: { savedAt: number }
}
export interface ServerSettings { storageRepo: string; imageHost: 'jsdelivr' | 'github'; maxImagePx: number }
export interface HostedImage { url: string; width: number; height: number; bytes: number }
export interface UrlCheck { ok: boolean; status: number; type: string; width: number; height: number; bytes: number; error: string }

export interface WebmailSignature { label: string; html: string; outlookHtml?: string }
export interface WebmailRule { address: string; profile: string }
export interface WebmailSites { gmail: boolean; outlook: boolean; icloud: boolean }
export interface Webmail {
  /** The default signature on its own, for add-on version 1. */
  html: string
  profile: string
  updatedAt: number
  signatures: Record<string, WebmailSignature>
  rules: WebmailRule[]
  defaultProfile: string
  sites: WebmailSites
  replies: boolean
}

export interface BackupEntry { name: string; savedAt: number; bytes: number }

/** `replace` takes over a Mail signature SigFree does not manage yet (its id), so the account keeps it as its default. */
export interface MailInstallItem { profile: string; name: string; html: string; replace?: string }
export interface MailInstallRequest { signatures: MailInstallItem[]; assign?: Record<string, string>; restart?: boolean }
export interface MailInstalled { profile: string; name: string; id: string; created: boolean }
export type MailInstallResult =
  | { ok: true; restarted: boolean; installed: MailInstalled[]; assigned: number }
  | { ok: false; needsRestart: true; error: string; installed: MailInstalled[]; notDone: { profile: string; name: string }[]; assignPending: boolean }
  | { ok: false; code: 'access' | 'missing' | 'quit'; error: string }

/* ---------- Calls ---------- */

export const api = {
  status: () => call<ServerStatus>('/api/status', { timeout: 20000 }),

  settings: () => call<ServerSettings>('/api/settings'),
  saveSettings: (patch: Partial<ServerSettings>) => call<ServerSettings>('/api/settings', json('PUT', patch)),
  setupStorage: () => call<StorageStatus>('/api/storage/setup', { method: 'POST', timeout: 60000 }),

  /** Sends picture bytes. The server checks them, saves them in picture storage and returns a public link. */
  /** `maxPx` is for a HEIC banner, which the server resizes. It only raises the size from Settings. */
  uploadImage: (image: Blob, maxPx = 0) => call<HostedImage>(maxPx ? `/api/images?max=${maxPx}` : '/api/images', { method: 'POST', body: image, timeout: 120000 }),
  checkUrls: async (urls: string[]) => (await call<{ results: Record<string, UrlCheck> }>('/api/check-urls', json('POST', { urls }, 60000))).results,
  repairUrls: async (urls: string[]) => (await call<{ map: Record<string, string> }>('/api/repair-urls', json('POST', { urls }, 90000))).map,

  webmail: () => call<Webmail>('/api/webmail-signature'),
  saveWebmail: (body: Omit<Webmail, 'updatedAt'>, expectedUpdatedAt?: number) => call<Webmail>('/api/webmail-signature', json('PUT', { ...body, expectedUpdatedAt })),

  state: () => call<{ state: unknown; savedAt: number }>('/api/state'),
  saveState: (state: unknown, expectedSavedAt?: number) => call<{ savedAt: number }>('/api/state', json('PUT', { state, expectedSavedAt })),
  backups: () => call<BackupEntry[]>('/api/backups'),
  backup: (name: string) => call<{ state: unknown; savedAt: number }>(`/api/backups/${encodeURIComponent(name)}`),

  /** Mail answers 200 when done and 409, 403 or 404 with a reason; those come back as results, not errors. */
  installMail: async (request: MailInstallRequest): Promise<MailInstallResult> => {
    try {
      return await call<MailInstallResult>('/api/mail/install', json('POST', request, 90000))
    } catch (error) {
      if (error instanceof ApiError && [403, 404, 409].includes(error.status) && error.data.ok === false) return error.data as unknown as MailInstallResult
      throw error
    }
  },
  openFullDiskAccess: () => call<{ ok: true }>('/api/mail/open-access', { method: 'POST' }),
  /** Opens the add-on folder in Finder, for Chrome's Load unpacked. */
  revealAddon: () => call<{ ok: true; folder: string }>('/api/addon/reveal', { method: 'POST' }),
}

/** Plain words for any error, for a toast or a line under a control. */
export function errorText(error: unknown, fallback = 'Something went wrong. Try again.'): string {
  return error instanceof Error && error.message ? error.message : fallback
}
