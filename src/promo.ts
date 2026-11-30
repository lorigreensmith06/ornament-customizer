import { API } from './DownloadPanel'

export type PromoCheck = {
  valid: boolean
  reason: 'ok' | 'unknown' | 'inactive' | 'expired' | 'exhausted'
  remaining: number
}

// Lightweight validity check so the cart can show remaining downloads
// before checkout. The checkout itself re-validates authoritatively.
export async function checkPromoCode(code: string): Promise<PromoCheck> {
  const res = await fetch(`${API}/api/promo/check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  })
  if (!res.ok) throw new Error(`Promo check failed (${res.status})`)
  return (await res.json()) as PromoCheck
}

export function promoReasonText(reason: string): string {
  switch (reason) {
    case 'inactive': return 'This code is no longer active.'
    case 'expired': return 'This code has expired.'
    case 'exhausted': return 'This code has no downloads left.'
    default: return 'Invalid promo code.'
  }
}
