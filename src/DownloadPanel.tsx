import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { downloadOrderItem as fetchOrderItemDownload } from './orders'
import { checkPromoCode, promoReasonText } from './promo'
import { useSession } from './session'
import { downloadWithPass, startPassCheckout } from './pass'
import { trackEvent } from './analytics'
import { ornamentDesigns } from './data/designs'

export const API = import.meta.env.DEV
  ? (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000')
  : 'https://api.ornamentcreator.com'

function designFor(file: string) {
  return ornamentDesigns.find((d) => d.file === file)
}

type Job = {
  id: string
  status: 'queued' | 'running' | 'ready' | 'failed'
  download_url: string | null
  preview_url: string | null
  error: string | null
}

async function readResponse(response: Response) {
  const data = await response.json()
  if (!response.ok) {
    throw new Error(typeof data.detail === 'string'
      ? data.detail : JSON.stringify(data.detail ?? data))
  }
  return data
}

type OrderItem = {
  id: number
  product: string
  name: string
  quantity: number
  status: string
  label: string
}

export default function DownloadPanel({ name, selectedModel, showName, selectedFont, textSize, outerDecoration, innerDecoration, configParams, downloadUrl, stlValid, paid, paidSessionId, paramsKey, printedOrdered, order, hasOrderAccess, onDismissOrder, onReady, onAddToCart, onPromoOrder, generatedJobId, previewUrl }: {

  name: string
  selectedModel: string
  showName: boolean
  selectedFont: string
  textSize: number
  outerDecoration?: string
  innerDecoration?: string
  // Config-driven ornaments submit their whole customization here.
  configParams?: Record<string, unknown>
  downloadUrl?: string | null
  generatedJobId?: string | null
  previewUrl?: string | null
  stlValid?: boolean
  paid?: boolean
  printedOrdered?: boolean
  order?: { id: string; key: string; status: string;
            items: OrderItem[] } | null
  hasOrderAccess?: boolean
  onDismissOrder?: () => void
  paidSessionId?: string | null
  paramsKey?: string
  onReady?: (downloadUrl: string, previewUrl: string, jobId?: string) => void
  onAddToCart?: (product: 'stl' | 'printed') => void
  onPromoOrder?: (orderId: string, key: string, promo: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [overlayShown, setOverlayShown] = useState(false)
  const [buying, setBuying] = useState(false)
  const [purchaseKind, setPurchaseKind] =
    useState<'stl' | 'printed' | 'pass'>('stl')
  const session = useSession()
  const passCredits = session?.pass.downloads_remaining ?? 0
  const passActive = Boolean(session?.pass.active) && passCredits > 0
  const [promoInput, setPromoInput] = useState('')
  const [promoApplied, setPromoApplied] =
    useState<{ code: string; remaining: number } | null>(null)
  const [promoError, setPromoError] = useState('')
  const [promoBusy, setPromoBusy] = useState(false)
  // Hides the purchase options after a promo redemption so the same
  // STL can't burn a second redemption.
  const [redeemed, setRedeemed] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const active = useRef<AbortController | null>(null)
  const successTimer = useRef<number | null>(null)

  // Parameter changes abort in-flight polling; the last successful
  // download URL is owned by App and intentionally survives this.
  useEffect(() => {
    active.current?.abort()
    active.current = null
    window.clearTimeout(successTimer.current ?? undefined)
    setBusy(false)
    setMessage('')
    setError('')
    setSuccess(false)
    setRedeemed(false)
    return () => { active.current?.abort() }
  }, [name, selectedModel, showName, selectedFont, textSize,
      outerDecoration, innerDecoration, configParams])

  // The preview overlay outlives `busy` briefly so it can fade out
  // instead of vanishing the moment the job resolves.
  useEffect(() => {
    if (busy) {
      setOverlayShown(true)
      return
    }
    if (!overlayShown) return
    const t = window.setTimeout(() => setOverlayShown(false), 400)
    return () => window.clearTimeout(t)
  }, [busy, overlayShown])

  async function generate() {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    setBusy(true)
    setError('')
    setSuccess(false)
    setMessage('Submitting…')
    try {
      const design = designFor(selectedModel)
      if (!design) throw new Error('No generator mapping for this design.')
      const body: Record<string, unknown> = configParams
        ? { ornament: design.ornament, params: configParams }
        : {
            name: showName ? name.trim() : '',
            ornament: design.ornament,
            show_text: showName,
            font_style: selectedFont,
            font_size: textSize,
          }
      if (!configParams && design.backendDesign) {
        body.snowflake_design = design.backendDesign
        body.outer_decoration = outerDecoration ?? 'none'
        body.inner_decoration = innerDecoration ?? 'none'
      }
      const created = await readResponse(await fetch(`${API}/api/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      })) as { id: string }

      while (!signal.aborted) {
        const job = await readResponse(await fetch(`${API}/api/jobs/${created.id}`, {
          signal,
        })) as Job
        if (signal.aborted) return
        if (job.status === 'failed') throw new Error(job.error || 'Generation failed.')
        if (job.status === 'ready') {
          if (!job.download_url) throw new Error('Missing download URL.')
          if (!job.preview_url) throw new Error('Missing preview URL.')
          const url = `${API}${job.download_url}`
          const preview = `${API}${job.preview_url}`
          onReady?.(url, preview, job.id)
          setMessage(showName ? `Ready: ${name.trim()}` : 'Ready')
          setSuccess(true)
          window.clearTimeout(successTimer.current ?? undefined)
          successTimer.current = window.setTimeout(() => setSuccess(false), 5000)
          return
        }
        setMessage(job.status === 'queued' ? 'Waiting for Houdini…' : 'Generating STL…')
        await new Promise(resolve => window.setTimeout(resolve, 1500))
      }
    } catch (err) {
      if (!signal.aborted) {
        setMessage('')
        setError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (active.current === controller) {
        active.current = null
        setBusy(false)
      }
    }
  }

  async function downloadOrderItem(item: OrderItem) {
    if (!order) return
    setError('')
    try {
      await fetchOrderItemDownload(order.key, order.id, item)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function applyPromo() {
    setPromoError('')
    setPromoApplied(null)
    const code = promoInput.trim()
    if (!code) return
    setPromoBusy(true)
    try {
      const result = await checkPromoCode(code)
      if (result.valid) {
        setPromoApplied({ code: code.toUpperCase(),
                          remaining: result.remaining })
      } else {
        setPromoError(promoReasonText(result.reason))
      }
    } catch (err) {
      setPromoError(err instanceof Error ? err.message : String(err))
    } finally {
      setPromoBusy(false)
    }
  }

  async function buy(product: 'stl' | 'printed') {
    setBuying(true)
    setError('')
    try {
      const data = await readResponse(await fetch(`${API}/api/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          job_id: generatedJobId, product,
          // The explicit "Download STL" button is the acknowledgment.
          digital_ack: true,
          promo_code: promoInput.trim(),
        }),
      })) as { url?: string; order_id?: string; access_token?: string;
               promo?: string }
      if (data.access_token && data.order_id && data.promo) {
        // Promo redemption: no Stripe redirect — the order is already
        // paid and its STL is staged for download.
        setRedeemed(true)
        onPromoOrder?.(data.order_id, data.access_token, data.promo)
        setBuying(false)
        return
      }
      const url = data.url
      if (!url) throw new Error('Checkout failed — no payment URL.')
      // Stripe Checkout is a full-page redirect; React state does not
      // survive it, so stash the artifact for the return trip.
      sessionStorage.setItem('pendingPurchase', JSON.stringify({
        name, selectedModel, showName, selectedFont, textSize,
        url: downloadUrl, preview: previewUrl, job: generatedJobId,
        key: paramsKey, product, params: configParams,
      }))
      window.location.href = url
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBuying(false)
    }
  }

  async function buyPass() {
    setBuying(true)
    setError('')
    try {
      await startPassCheckout(session?.email)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBuying(false)
    }
  }

  // Spend one pass credit: the backend mints a regular order whose
  // confirmation + download reuse the standard order flow.
  async function downloadViaPass() {
    if (!generatedJobId || buying) return
    setBuying(true)
    setError('')
    try {
      const r = await downloadWithPass(generatedJobId)
      setRedeemed(true)
      onPromoOrder?.(r.order_id, r.access_token, 'creator-pass')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBuying(false)
    }
  }

  return (
    <div style={{ marginTop: '1rem' }}>
      {!stlValid && (
        <button type="button" id="generate-stl-btn" onClick={generate}
          disabled={busy || (showName && !/[A-Za-z0-9]/.test(name))}>
          {busy ? 'Generating…' : 'Generate STL'}
        </button>
      )}
      {stlValid && !paid && !redeemed && (
        <>
          <p className="ready-note">Your ornament is ready</p>
          {passActive && !order && (
            <button type="button" className="buy-button pass-download-btn"
              onClick={downloadViaPass}
              disabled={busy || buying || !generatedJobId}>
              {buying ? 'Preparing…'
                : `Download with Creator Pass — ${passCredits} left`}
            </button>
          )}
          <div className="purchase-options" role="radiogroup"
            aria-label="Purchase options">
            <button type="button" role="radio"
              aria-checked={purchaseKind === 'stl'}
              className={`purchase-option${purchaseKind === 'stl' ? ' selected' : ''}`}
              onClick={() => setPurchaseKind('stl')}>
              <span className="purchase-option-title">Download STL — $3</span>
              <span className="purchase-option-desc">
                Download the personalized 3D-printable file.
              </span>
            </button>
            <button type="button" role="radio"
              aria-checked={purchaseKind === 'pass'}
              className={`purchase-option${purchaseKind === 'pass' ? ' selected' : ''}`}
              onClick={() => {
                setPurchaseKind('pass')
                trackEvent('pass_option_selected')
              }}>
              <span className="purchase-option-title">
                Creator Pass — $10
              </span>
              <span className="purchase-option-desc">
                30 days · 30 STL downloads · every design. No
                subscription.
              </span>
            </button>
            <button type="button" role="radio"
              aria-checked={purchaseKind === 'printed'}
              className={`purchase-option${purchaseKind === 'printed' ? ' selected' : ''}`}
              onClick={() => setPurchaseKind('printed')}>
              <span className="purchase-option-title">Printed Ornament — $15</span>
              <span className="purchase-option-desc">
                Have your personalized ornament printed and shipped to you.
              </span>
            </button>
          </div>
          {purchaseKind === 'stl' ? (
            <>
              <button type="button" className="buy-button"
                onClick={() => buy('stl')}
                disabled={busy || buying || !generatedJobId}>
                {buying ? 'Redirecting…'
                  : promoApplied ? 'Redeem Free' : 'Buy Now – $3'}
              </button>
              <button type="button" className="cart-button"
                onClick={() => onAddToCart?.('stl')}
                disabled={busy || buying || !generatedJobId}>
                Add to Cart
              </button>
              <label className="promo-label" htmlFor="promo-entry-input">
                Have a promo code?
              </label>
              <div className="promo-entry">
                <input id="promo-entry-input" type="text" value={promoInput}
                  placeholder="Enter code"
                  autoComplete="off"
                  onChange={(e) => {
                    setPromoInput(e.target.value)
                    setPromoApplied(null)
                    setPromoError('')
                  }} />
                <button type="button" className="cart-promo-apply"
                  onClick={applyPromo}
                  disabled={promoBusy || !promoInput.trim()}>
                  {promoBusy ? '…' : 'Apply'}
                </button>
              </div>
              {promoApplied && (
                <p className="cart-promo-ok">
                  ✓ {promoApplied.code} applied —{' '}
                  {promoApplied.remaining} download
                  {promoApplied.remaining === 1 ? '' : 's'} remaining
                </p>
              )}
              {promoError && (
                <p className="cart-promo-error" role="alert">
                  {promoError}
                </p>
              )}
            </>
          ) : purchaseKind === 'printed' ? (
            <>
              <button type="button" className="buy-button"
                onClick={() => buy('printed')}
                disabled={busy || buying || !generatedJobId}>
                {buying ? 'Redirecting…' : 'Buy Now – $15'}
              </button>
              <button type="button" className="cart-button"
                onClick={() => onAddToCart?.('printed')}
                disabled={busy || buying || !generatedJobId}>
                Add to Cart
              </button>
            </>
          ) : (
            <>
              <button type="button" className="buy-button"
                onClick={buyPass}
                disabled={busy || buying}>
                {buying ? 'Redirecting…' : 'Get the Creator Pass – $10'}
              </button>
              <small className="purchase-note">
                One-time payment. No subscription, no renewals —
                your pass works for every design.
              </small>
            </>
          )}
        </>
      )}
      {printedOrdered && (
        <small className="purchase-note">
          Order received! Your printed ornament order has been paid.
        </small>
      )}
      {order && (
        <div className="order-confirm" data-clarity-mask="true">
          <p className="order-confirm-title">Order Confirmed!</p>
          <div className="order-confirm-items">
            {order.items.map((item) => (
              <div className="order-confirm-item" key={item.id}>
                <span className="order-confirm-name">
                  {item.name ? `"${item.name}"` : 'Snowflake'}
                </span>
                <span className="order-item-type">
                  {item.product === 'stl' ? 'Digital STL'
                    : item.product === 'creator_pass' ? 'Creator Pass'
                    : 'Printed Ornament'}
                  {item.quantity > 1 ? ` × ${item.quantity}` : ''}
                </span>
                {item.product === 'stl' ? (
                  <button type="button"
                    className="download-link order-download"
                    disabled={item.status !== 'ready'}
                    onClick={() => downloadOrderItem(item)}>
                    {item.status === 'ready'
                      ? 'Download STL' : 'Preparing…'}
                  </button>
                ) : item.product === 'creator_pass' ? (
                  <small className="order-item-note">Pass activated</small>
                ) : (
                  <small className="order-item-note">Order placed</small>
                )}
              </div>
            ))}
          </div>
          <button type="button" className="cart-continue"
            onClick={onDismissOrder}>
            Create Another Ornament
          </button>
        </div>
      )}
      {!order && hasOrderAccess && (
        <Link className="order-reopen" to="/orders">
          View My Orders
        </Link>
      )}
      {downloadUrl && paid && paidSessionId && (
        <>
          <a className="download-link"
            href={`${downloadUrl}?session_id=${encodeURIComponent(paidSessionId)}`}>
            Download STL
          </a>
          <small className="purchase-note">
            ✓ Payment successful — your STL is ready to download.
          </small>
        </>
      )}
      {overlayShown && createPortal(
        <div className={`generating-overlay${busy ? '' : ' fading'}`}
          role="status">
          <div className="generating-card">
            <svg className="generating-flake" viewBox="-12 -12 24 24"
              aria-hidden="true" fill="none" stroke="currentColor"
              strokeWidth="1.4" strokeLinecap="round">
              <g id="gen-flake-arm">
                <path d="M0 0V-9" />
                <path d="M0 -4.5 -2.2 -6.7M0 -4.5 2.2 -6.7" />
                <path d="M0 -7 -1.6 -8.6M0 -7 1.6 -8.6" />
              </g>
              <use href="#gen-flake-arm" transform="rotate(60)" />
              <use href="#gen-flake-arm" transform="rotate(120)" />
              <use href="#gen-flake-arm" transform="rotate(180)" />
              <use href="#gen-flake-arm" transform="rotate(240)" />
              <use href="#gen-flake-arm" transform="rotate(300)" />
            </svg>
            <p className="generating-text">Creating your ornament…</p>
            {message && (
              <p className="generating-sub">{message}</p>
            )}
          </div>
        </div>,
        document.querySelector('.preview') ?? document.body,
      )}
      {success && createPortal(
        <p className="success-banner" role="status">
          ✓ STL generated successfully — ready to download.
        </p>,
        document.querySelector('.preview') ?? document.body,
      )}
      <details className="product-details">
        <summary>Product details &amp; shipping</summary>
        <div className="product-details-body">
          <p><strong>Printed Ornament — $15</strong></p>
          <ul>
            <li>Made-to-order 3D-printed ornament</li>
            <li>
              Metallic bronze PLA plastic — an antique bronze finish;
              plastic, not actual metal
            </li>
            <li>
              Approximately 3.6 inches tall. Width varies depending on
              the personalized name.
            </li>
          </ul>
          <p><strong>Digital STL Download — $3</strong></p>
          <ul>
            <li>Personalized STL file — requires a 3D printer</li>
            <li>Digital product only; available after payment</li>
          </ul>
          <p><strong>Production &amp; shipping</strong></p>
          <p>
            Each ornament is made to order and shipped directly to you.
            Estimated delivery: 8–11 business days, including production
            and shipping. U.S. shipping is included in the price.
          </p>
        </div>
      </details>
      <p role="status" data-clarity-mask="true">{message}</p>
      {error && <pre role="alert" style={{ whiteSpace: 'pre-wrap', color: '#a02424' }}>
        {error}
      </pre>}
    </div>
  )
}
