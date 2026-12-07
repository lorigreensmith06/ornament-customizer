import { useSyncExternalStore } from 'react'
import { API } from './DownloadPanel'

/* Creator Pass sign-in session. The bearer token lives in localStorage
   (same pattern as order access keys) and is sent in the X-Pass-Key
   header — never a URL parameter. The server stores only its hash. */

export type PassSummary = {
  active: boolean
  expires_at: number | null
  downloads_remaining: number
  downloads_used: number
}

export type PassSession = {
  token: string
  email: string
  expires_at: number
  pass: PassSummary
}

const KEY = 'passSession'
const listeners = new Set<() => void>()

function read(): PassSession | null {
  try {
    const raw = localStorage.getItem(KEY)
    const s = raw ? JSON.parse(raw) : null
    if (s?.token && s?.email && (s.expires_at ?? 0) * 1000 > Date.now()) {
      return s
    }
  } catch { /* corrupted — treat as signed out */ }
  return null
}

let current: PassSession | null = read()

function store(s: PassSession | null) {
  current = s
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s))
    else localStorage.removeItem(KEY)
  } catch { /* storage blocked — session lives in memory only */ }
  listeners.forEach((l) => l())
}

export function getSession(): PassSession | null {
  return current
}

export function useSession(): PassSession | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    getSession,
  )
}

export function setPassSummary(pass: PassSummary) {
  if (current) store({ ...current, pass })
}

async function post(path: string, body: unknown) {
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json()
  if (!res.ok) {
    throw new Error(typeof data.detail === 'string'
      ? data.detail : 'Something went wrong — try again.')
  }
  return data
}

export async function requestLoginCode(email: string) {
  return (await post('/api/auth/login', { email })) as {
    sent: boolean
    cooldown?: boolean
    message?: string
  }
}

export async function verifyLoginCode(email: string, code: string) {
  const data = await post('/api/auth/verify', { email, code })
  store({
    token: data.token,
    email: data.email,
    expires_at: data.expires_at,
    pass: data.pass,
  })
}

/* Re-validate the stored token and refresh the pass summary. A 401
   means the session is gone server-side — sign out locally. Never
   throws: a network blip leaves the stored session alone. */
export async function refreshSession() {
  if (!current) return
  try {
    const res = await fetch(`${API}/api/auth/session`, {
      headers: { 'X-Pass-Key': current.token },
    })
    if (res.status === 401) {
      store(null)
      return
    }
    if (!res.ok) return
    const data = await res.json()
    store({ ...current, expires_at: data.expires_at, pass: data.pass })
  } catch { /* offline — keep the stored session */ }
}

export function signOut() {
  const token = current?.token
  store(null)
  if (token) {
    fetch(`${API}/api/auth/logout`, {
      method: 'POST',
      headers: { 'X-Pass-Key': token },
    }).catch(() => {})
  }
}
