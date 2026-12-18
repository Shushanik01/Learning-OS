import { type FormEvent, useState } from 'react'
import { useNavigate } from 'react-router'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { normalizeApiError } from '../../services/api-error.ts'
import { useLoginMutation } from './authApi.ts'

type SecondFactor = 'totp' | 'recovery'

/** The server gives one answer for every failure, and so does this page. */
function loginError(error: unknown) {
  const apiError = normalizeApiError(error)
  if (apiError.status === 401) {
    return <p role="alert" className="form-error">Invalid email, password or code.</p>
  }
  if (apiError.status === 429) {
    return (
      <p role="alert" className="form-error">
        Too many failed attempts. Sign-in is blocked for up to 3 hours.
      </p>
    )
  }
  return <ApiErrorMessage error={apiError} />
}

export function LoginPage() {
  const navigate = useNavigate()
  const [login, { isLoading, error }] = useLoginMutation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [factor, setFactor] = useState<SecondFactor>('totp')
  const [code, setCode] = useState('')

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    const result = await login({
      email,
      password,
      ...(factor === 'totp' ? { totpCode: code } : { recoveryCode: code }),
    })
    if (!result.error) void navigate('/', { replace: true })
  }

  return (
    <main className="auth-page">
      <h1>Sign in to Learning OS</h1>
      <form onSubmit={(event) => void onSubmit(event)} className="auth-form">
        <label>
          Email
          <input type="email" autoComplete="username" required value={email}
            onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          Password
          <input type="password" autoComplete="current-password" required value={password}
            onChange={(e) => setPassword(e.target.value)} />
        </label>
        <label>
          {factor === 'totp' ? 'Authenticator code' : 'Recovery code'}
          <input
            type="text"
            required
            autoComplete="one-time-code"
            inputMode={factor === 'totp' ? 'numeric' : 'text'}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="link-button"
          onClick={() => {
            setFactor(factor === 'totp' ? 'recovery' : 'totp')
            setCode('')
          }}
        >
          {factor === 'totp' ? 'Use a recovery code instead' : 'Use the authenticator app instead'}
        </button>
        {error && loginError(error)}
        <button type="submit" disabled={isLoading}>
          {isLoading ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </main>
  )
}
