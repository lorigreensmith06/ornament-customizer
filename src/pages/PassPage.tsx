import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  refreshSession,
  requestLoginCode,
  signOut,
  useSession,
  verifyLoginCode,
  type PassSession,
} from '../session'
import { startPassCheckout, verifyCheckoutReturn } from '../pass'
import { trackEvent } from '../analytics'

/* /pass — the Creator Pass page. Signed-out visitors see the purchase
   card and a sign-in card (email → 6-digit code). Signed-in customers
   see their downloads balance, expiry, and account controls. Also the
   Stripe return target for pass purchases. */

const PASS_BENEFITS = [
  'Up to 30 personalized STL downloads',
  'Access to all customizable ornament designs',
  '30 days of creative fun',
  'One-time payment — no subscription',
  'No automatic renewals, nothing to cancel',
]

function ProductCard({ email, cta }: { email?: string; cta?: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function buy() {
    setBusy(true)
    setError('')
    try {
      await startPassCheckout(email)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  return (
    <div className="card pass-card">
      <h2 className="pass-card-title">30-Day Creator Pass — $10</h2>
      <p className="pass-card-lead">
        Create personalized ornaments for your family, friends,
        teachers, and neighbors.
      </p>
      <ul className="pass-benefits">
        {PASS_BENEFITS.map((b) => (
          <li key={b}>{b}</li>
        ))}
      </ul>
      <p className="pass-digital-note">
        Digital STL downloads for your own 3D printer —
        not a physical ornament.
      </p>
      <button type="button" className="btn buy-button" onClick={buy}
        disabled={busy}>
        {busy ? 'Redirecting…' : cta ?? 'Get the Creator Pass — $10'}
      </button>
      {error && <p className="cart-promo-error" role="alert">{error}</p>}
    </div>
  )
}

function SignInCard({ prefill }: { prefill?: string }) {
  const [step, setStep] = useState<'email' | 'code'>('email')
  const [email, setEmail] = useState(prefill ?? '')
  const [code, setCode] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function sendCode() {
    setError('')
    setNotice('')
    if (!email.includes('@')) {
      setError('Enter a valid email address.')
      return
    }
    setBusy(true)
    try {
      const data = await requestLoginCode(email)
      if (data.cooldown && data.message) setNotice(data.message)
      setStep('code')
      trackEvent('signin_code_sent')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function verify() {
    setError('')
    setBusy(true)
    try {
      await verifyLoginCode(email, code)
      trackEvent('signin_completed')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card pass-card" data-clarity-mask="true">
      <h2 className="pass-card-title">Sign In</h2>
      <p className="pass-card-lead">
        Enter your email and we'll send you a sign-in code —
        no password needed.
      </p>
      {step === 'email' ? (
        <div className="free-offer-form">
          <label htmlFor="signin-email">Email address</label>
          <input
            id="signin-email" type="email" value={email}
            placeholder="you@example.com" autoComplete="email"
            onChange={(e) => setEmail(e.target.value)}
          />
          <button className="btn" disabled={busy} onClick={sendCode}>
            {busy ? 'Sending…' : 'Email me a code'}
          </button>
        </div>
      ) : (
        <div className="free-offer-form">
          <label htmlFor="signin-code">
            Enter the 6-digit code we emailed {email}
          </label>
          <input
            id="signin-code" inputMode="numeric" maxLength={6}
            value={code} placeholder="123456" autoComplete="one-time-code"
            onChange={(e) => setCode(e.target.value)}
          />
          <button className="btn" disabled={busy || code.length !== 6}
            onClick={verify}>
            {busy ? 'Verifying…' : 'Sign in'}
          </button>
          <button className="btn secondary" onClick={sendCode}
            disabled={busy}>
            Resend code
          </button>
        </div>
      )}
      {notice && <p className="free-offer-notice">{notice}</p>}
      {error && (
        <pre role="alert" className="free-offer-error">{error}</pre>
      )}
    </div>
  )
}

function AccountCard({ session }: { session: PassSession }) {
  const { pass } = session
  const expires = pass.expires_at
    ? new Date(pass.expires_at * 1000).toLocaleDateString(undefined, {
        month: 'long', day: 'numeric', year: 'numeric',
      })
    : null

  return (
    <div className="card pass-card" data-clarity-mask="true">
      <h2 className="pass-card-title">My Pass</h2>
      <p className="pass-account-email">Signed in as {session.email}</p>
      {pass.active ? (
        <div className="pass-stats">
          <div className="pass-stat">
            <span className="pass-stat-value">
              {pass.downloads_remaining}
            </span>
            <span className="pass-stat-label">downloads left</span>
          </div>
          <div className="pass-stat">
            <span className="pass-stat-value">
              {pass.downloads_used}
            </span>
            <span className="pass-stat-label">downloaded</span>
          </div>
          <div className="pass-stat">
            <span className="pass-stat-value pass-stat-date">
              {expires}
            </span>
            <span className="pass-stat-label">access ends</span>
          </div>
        </div>
      ) : (
        <p className="pass-card-lead">
          {pass.downloads_used > 0
            ? 'Your pass has ended. Get another one below to keep creating!'
            : 'No active pass yet — get one below to unlock 30 downloads.'}
        </p>
      )}
      {pass.active && (
        <Link className="btn buy-button" to="/create">
          Create an Ornament
        </Link>
      )}
      <button type="button" className="btn secondary"
        onClick={signOut}>
        Sign Out
      </button>
    </div>
  )
}

export default function PassPage() {
  const session = useSession()
  const [params] = useSearchParams()
  const cancelled = params.get('payment') === 'cancelled'
  const [notice, setNotice] = useState('')
  const [paidNotice, setPaidNotice] = useState(false)

  // Stripe return: verify server-side, thank the buyer, refresh the
  // pass summary if they're already signed in on this device.
  useEffect(() => {
    const payment = params.get('payment')
    const sessionId = params.get('session_id')
    if (payment !== 'success' || !sessionId) return
    verifyCheckoutReturn(sessionId)
      .then(({ paid }) => {
        if (!paid) return
        setPaidNotice(true)
        // Count each completed purchase once, even on reloads.
        const flag = `passPurchased:${sessionId}`
        if (!localStorage.getItem(flag)) {
          localStorage.setItem(flag, '1')
          trackEvent('pass_purchased')
        }
        refreshSession()
      })
      .catch(() =>
        setNotice("We couldn't verify that payment yet — if you were "
          + 'charged, sign in below and your pass will appear.'))
  }, [params])

  return (
    <div className="page">
      <h1 className="page-title">Creator Pass</h1>
      <p className="page-sub">
        One payment, a month of personalized ornaments — up to 30
        custom STL downloads across every design.
      </p>

      {paidNotice && (
        <p className="success-banner pass-banner" role="status">
          ✓ Payment complete — your Creator Pass is active!
          {session ? '' : ' Sign in below with your checkout email to use it.'}
        </p>
      )}
      {cancelled && (
        <p className="pass-notice" role="status">
          Checkout was cancelled — nothing was charged.
        </p>
      )}
      {notice && (
        <p className="pass-notice" role="status">{notice}</p>
      )}

      {session ? (
        <>
          <AccountCard session={session} />
          <ProductCard
            email={session.email}
            cta={session.pass.active
              ? 'Buy Another Pass — $10'
              : 'Buy a Pass — $10'}
          />
        </>
      ) : (
        <div className="pass-grid">
          <ProductCard />
          <SignInCard />
        </div>
      )}
    </div>
  )
}
