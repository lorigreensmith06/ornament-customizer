import { API } from './DownloadPanel'
import { getSession, setPassSummary } from './session'
import { trackEvent } from './analytics'

/* Creator Pass purchase + download calls. */

export async function startPassCheckout(email?: string) {
  trackEvent('pass_checkout_started')
  const res = await fetch(`${API}/api/pass/checkout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email ?? '' }),
  })
  const data = await res.json()
  if (!res.ok) {
    trackEvent('pass_checkout_failed', { status: res.status })
    throw new Error(typeof data.detail === 'string'
      ? data.detail : 'Checkout failed — try again.')
  }
  if (!data.url) throw new Error('Checkout failed — no payment URL.')
  window.location.href = data.url
}

export type PassDownloadResult = {
  order_id: string
  access_token: string
  item_id: number
  downloads_remaining?: number
  reused?: boolean
}

/* Spend one pass credit to secure the generated job's STL. Returns the
   order entitlement to hand to the standard order/download flow. */
export async function downloadWithPass(jobId: string) {
  const session = getSession()
  if (!session) throw new Error('Sign in to use your Creator Pass.')
  const res = await fetch(`${API}/api/pass/download`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Pass-Key': session.token,
    },
    body: JSON.stringify({ job_id: jobId }),
  })
  const data = await res.json()
  if (!res.ok) {
    throw new Error(typeof data.detail === 'string'
      ? data.detail : `Download failed (${res.status}).`)
  }
  const result = data as PassDownloadResult
  if (result.downloads_remaining != null) {
    setPassSummary({
      ...session.pass,
      downloads_remaining: result.downloads_remaining,
      downloads_used: session.pass.downloads_used + (result.reused ? 0 : 1),
    })
  }
  if (!result.reused) trackEvent('pass_download')
  return result
}

/* Verify a Stripe Checkout return (?payment=success&session_id=...).
   The backend is authoritative — the URL alone grants nothing. */
export async function verifyCheckoutReturn(sessionId: string) {
  const res = await fetch(
    `${API}/api/checkout/status?session_id=${encodeURIComponent(sessionId)}`)
  if (!res.ok) throw new Error('Could not verify the payment.')
  return (await res.json()) as {
    paid: boolean
    product?: string
    order_id?: string
    access_token?: string
  }
}
