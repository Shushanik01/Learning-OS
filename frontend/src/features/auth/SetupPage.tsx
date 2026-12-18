import { type FormEvent, useState } from 'react'
import { useNavigate } from 'react-router'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import {
  type RegisterResponse,
  useConfirmTotpMutation,
  useRegisterMutation,
} from './authApi.ts'

/**
 * First-run setup, three steps:
 * 1. account (email, password, one-time setup token),
 * 2. scan the QR code and enter the first code from the authenticator app,
 * 3. save the 10 recovery codes (shown only once).
 */
export function SetupPage() {
  const navigate = useNavigate()
  const [register, registerState] = useRegisterMutation()
  const [confirm, confirmState] = useConfirmTotpMutation()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [setupToken, setSetupToken] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [enrollment, setEnrollment] = useState<RegisterResponse | null>(null)
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null)
  const [saved, setSaved] = useState(false)

  async function onRegister(event: FormEvent) {
    event.preventDefault()
    const result = await register({ email, password, setupToken })
    if (result.data) {
      setEnrollment(result.data)
      // The token is not needed any more; do not keep it in memory.
      setSetupToken('')
    }
  }

  async function onConfirm(event: FormEvent) {
    event.preventDefault()
    const result = await confirm({ email, password, totpCode })
    if (result.data) {
      setRecoveryCodes(result.data.recoveryCodes)
      setPassword('')
    }
  }

  if (recoveryCodes) {
    return (
      <main className="auth-page">
        <h1>Save your recovery codes</h1>
        <p>
          Each code works once if you lose access to the authenticator app.
          They are shown only now. Store them somewhere safe, outside this browser.
        </p>
        <ul className="recovery-codes" aria-label="Recovery codes">
          {recoveryCodes.map((code) => (
            <li key={code}><code>{code}</code></li>
          ))}
        </ul>
        <label className="checkbox">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
          I have saved these codes
        </label>
        <button type="button" disabled={!saved} onClick={() => void navigate('/', { replace: true })}>
          Continue
        </button>
      </main>
    )
  }

  if (enrollment) {
    return (
      <main className="auth-page">
        <h1>Connect your authenticator app</h1>
        <p>
          Scan this QR code with Microsoft Authenticator (add an account, then
          “Other account”), then enter the 6-digit code it shows.
        </p>
        <img src={enrollment.qrCodeDataUrl} alt="QR code for the authenticator app" width={240} height={240} />
        <p>
          Cannot scan? Enter this key manually: <code>{enrollment.secret}</code>
        </p>
        <form onSubmit={(event) => void onConfirm(event)} className="auth-form">
          <label>
            6-digit code
            <input type="text" required inputMode="numeric" autoComplete="one-time-code"
              value={totpCode} onChange={(e) => setTotpCode(e.target.value)} />
          </label>
          {confirmState.error && <ApiErrorMessage error={confirmState.error} />}
          <button type="submit" disabled={confirmState.isLoading}>Confirm</button>
        </form>
      </main>
    )
  }

  return (
    <main className="auth-page">
      <h1>Set up Learning OS</h1>
      <form onSubmit={(event) => void onRegister(event)} className="auth-form">
        <label>
          Email
          <input type="email" autoComplete="username" required value={email}
            onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          Password (at least 12 characters)
          <input type="password" autoComplete="new-password" required minLength={12}
            value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <label>
          Setup token
          <input type="password" autoComplete="off" required value={setupToken}
            onChange={(e) => setSetupToken(e.target.value)} />
        </label>
        {registerState.error && <ApiErrorMessage error={registerState.error} />}
        <button type="submit" disabled={registerState.isLoading}>Continue</button>
      </form>
    </main>
  )
}
