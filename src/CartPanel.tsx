import { useEffect, useState } from 'react'
import { checkPromoCode, promoReasonText } from './promo'

export type CartItem = {
  id: string
  jobId: string
  product: 'stl' | 'printed'
  name: string
  selectedModel: string
  showName: boolean
  selectedFont: string
  textSize: number
  outerDecor?: string
  innerDecor?: string
  // Config-driven ornaments carry their customization as submitted.
  params?: Record<string, unknown>
  downloadUrl: string
  previewUrl: string
  quantity: number
  addedAt: number
}

export const UNIT_PRICE: Record<CartItem['product'], number> = {
  stl: 3,
  printed: 15,
}

export default function CartPanel({ items, open, onClose, onQuantity, onRemove, onCheckout }: {
  items: CartItem[]
  open: boolean
  onClose: () => void
  onQuantity: (id: string, quantity: number) => void
  onRemove: (id: string) => void
  onCheckout: (items: CartItem[], digitalAck: boolean,
               promoCode: string) => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ack, setAck] = useState(false)
  const [promoInput, setPromoInput] = useState('')
  const [promoApplied, setPromoApplied] =
    useState<{ code: string; remaining: number } | null>(null)
  const [promoError, setPromoError] = useState('')
  const [promoBusy, setPromoBusy] = useState(false)
  const hasStl = items.some((i) => i.product === 'stl')
  const hasPrinted = items.some((i) => i.product === 'printed')
  const stlCount = items.filter((i) => i.product === 'stl').length
  const total = items.reduce(
    (sum, item) => sum + item.quantity * UNIT_PRICE[item.product], 0)

  // Reset acknowledgment when STL items leave the cart entirely.
  useEffect(() => {
    if (!hasStl) setAck(false)
  }, [hasStl])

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

  function checkout() {
    setBusy(true)
    setError('')
    // A typed-but-unapplied code is still sent — the backend validates
    // authoritatively and its error is shown here. Codes are dropped
    // entirely once a printed item is in the cart.
    onCheckout(items, ack, hasPrinted ? '' : promoInput.trim())
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setBusy(false))
  }

  return (
    <>
      {open && <div className="cart-backdrop" onClick={onClose} />}
      <aside className={`cart-drawer${open ? ' open' : ''}`}
        aria-hidden={!open}>
        <div className="cart-drawer-header">
          <span>Your Cart ({items.length})</span>
          <button type="button" className="cart-remove" aria-label="Close cart"
            onClick={onClose}>
            ×
          </button>
        </div>
        {items.length === 0 ? (
          <p className="cart-empty">Your cart is empty.</p>
        ) : (
          <>
            <div className="cart-items">
              {items.map((item) => (
                <div className="cart-item" key={item.id}>
                  <div className="cart-item-info">
                    <span className="cart-item-name" data-clarity-mask="true">
                      {item.showName && item.name ? `"${item.name}"` : 'Snowflake'}
                    </span>
                    <span className="cart-item-type">
                      {item.product === 'stl'
                        ? 'Digital STL Download' : 'Printed Ornament'}
                      {item.product === 'printed' && ` · Qty ${item.quantity}`}
                    </span>
                  </div>
                  <span className="cart-item-price">
                    ${UNIT_PRICE[item.product] * item.quantity}
                  </span>
                  <div className="cart-item-controls">
                    {item.product === 'printed' && (
                      <span className="qty-stepper">
                        <button type="button" aria-label="Decrease quantity"
                          disabled={item.quantity <= 1}
                          onClick={() => onQuantity(item.id, item.quantity - 1)}>
                          −
                        </button>
                        <span>{item.quantity}</span>
                        <button type="button" aria-label="Increase quantity"
                          disabled={item.quantity >= 50}
                          onClick={() => onQuantity(item.id, item.quantity + 1)}>
                          +
                        </button>
                      </span>
                    )}
                    <button type="button" className="cart-remove"
                      aria-label="Remove" onClick={() => onRemove(item.id)}>
                      ×
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <div className="cart-drawer-footer">
              <div className="cart-total">
                {promoApplied && !hasPrinted ? (
                  <>Total: <s>${total}</s> Free</>
                ) : (
                  <>Total: ${total}</>
                )}
              </div>
              {hasStl && !hasPrinted && (
                <div className="cart-promo">
                  <label className="promo-label" htmlFor="promo-code-input">
                    Have a promo code?
                  </label>
                  <div className="cart-promo-row">
                    <input id="promo-code-input" type="text"
                      value={promoInput}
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
                      {promoApplied.remaining < stlCount && (
                        <>. Not enough for all {stlCount} items.</>
                      )}
                    </p>
                  )}
                  {promoError && (
                    <p className="cart-promo-error" role="alert">
                      {promoError}
                    </p>
                  )}
                </div>
              )}
              {hasPrinted && hasStl && (
                <p className="cart-promo-note">
                  Promo codes apply to STL downloads only — remove printed
                  ornaments to use one.
                </p>
              )}
              {hasStl && (
                <label className="cart-ack">
                  <input type="checkbox" checked={ack}
                    onChange={(e) => setAck(e.target.checked)} />
                  <span>
                    I understand that I'm purchasing a digital STL file,
                    not a physical ornament.
                  </span>
                </label>
              )}
              {hasStl && !ack && (
                <p className="cart-ack-hint">
                  <svg viewBox="0 0 24 24" width="13" height="13"
                    fill="none" stroke="currentColor" strokeWidth="2"
                    strokeLinecap="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="10" />
                    <path d="M12 8v4M12 16h.01" />
                  </svg>
                  Please check the box above to continue to checkout.
                </p>
              )}
              <button type="button" className="buy-button" onClick={checkout}
                disabled={busy || !items.length || (hasStl && !ack)}>
                {busy ? 'Processing…' : promoApplied && !hasPrinted
                  ? 'Checkout — Free' : `Checkout — $${total.toFixed(2)}`}
              </button>
            </div>
          </>
        )}
        <button type="button" className="cart-continue" onClick={onClose}>
          Continue Customizing
        </button>
        {error && <pre role="alert"
          style={{ whiteSpace: 'pre-wrap', color: '#a02424' }}>{error}</pre>}
      </aside>
    </>
  )
}
