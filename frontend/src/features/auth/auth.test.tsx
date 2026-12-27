import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Provider } from 'react-redux'
import { RouterProvider } from 'react-router/dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTestRouter } from '../../app/router.tsx'
import { makeStore } from '../../app/store.ts'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const unauthorized = () =>
  json(401, { statusCode: 401, code: 'UNAUTHORIZED', message: 'Not signed in', requestId: 'r1' })

/** The timer bar asks for the open session on every page of the app; nobody has one here. */
const NO_ACTIVE_SESSION = () => json(200, { session: null, serverTime: new Date().toISOString() })

/** Routes a fake server by "METHOD /path" and records every request. */
function fakeServer(routes: Record<string, () => Response>) {
  const calls: { key: string; request: Request }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: Request) => {
      const key = `${input.method} ${new URL(input.url).pathname}`
      calls.push({ key, request: input })
      const handler = routes[key] ?? (key === 'GET /api/learning-sessions/active' ? NO_ACTIVE_SESSION : undefined)
      if (!handler) throw new Error(`Unexpected request: ${key}`)
      return handler()
    }),
  )
  return calls
}

function renderAt(path: string) {
  return render(
    <Provider store={makeStore()}>
      <RouterProvider router={createTestRouter([path])} />
    </Provider>,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('route guard', () => {
  it('sends a signed-out visitor to the login page', async () => {
    fakeServer({ 'GET /api/auth/session': unauthorized })
    renderAt('/cyber-security')

    expect(await screen.findByRole('heading', { name: 'Sign in to Learning OS' })).toBeInTheDocument()
  })

  it('shows a connection problem instead of the login page when the server is unreachable', async () => {
    fakeServer({ 'GET /api/auth/session': () => json(503, { statusCode: 503, code: 'X', message: 'down' }) })
    renderAt('/')

    // A 503 is retried twice (300 ms + 900 ms) before the error is shown.
    expect(await screen.findByRole('alert', {}, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Sign in to Learning OS' })).not.toBeInTheDocument()
  })
})

describe('login page', () => {
  const session = { user: { id: 'u1', email: 'owner@example.com' }, csrfToken: 'tok-1' }

  it('signs in with password and authenticator code, then shows the app', async () => {
    const calls = fakeServer({
      'GET /api/auth/session': unauthorized,
      'POST /api/auth/login': () => json(200, session),
    })
    const user = userEvent.setup()
    renderAt('/login')

    await user.type(screen.getByLabelText('Email'), 'owner@example.com')
    await user.type(screen.getByLabelText('Password'), 'correct horse battery')
    await user.type(screen.getByLabelText('Authenticator code'), '123456')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByRole('heading', { level: 2, name: 'Dashboard' })).toBeInTheDocument()
    const login = calls.find((call) => call.key === 'POST /api/auth/login')
    expect(await login?.request.clone().json()).toEqual({
      email: 'owner@example.com',
      password: 'correct horse battery',
      totpCode: '123456',
    })
  })

  it('can sign in with a recovery code instead', async () => {
    const calls = fakeServer({
      'GET /api/auth/session': unauthorized,
      'POST /api/auth/login': () => json(200, session),
    })
    const user = userEvent.setup()
    renderAt('/login')

    await user.click(screen.getByRole('button', { name: 'Use a recovery code instead' }))
    await user.type(screen.getByLabelText('Email'), 'owner@example.com')
    await user.type(screen.getByLabelText('Password'), 'correct horse battery')
    await user.type(screen.getByLabelText('Recovery code'), 'ABCD-EFGH-JKLM-NPQR')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    await screen.findByRole('heading', { level: 2, name: 'Dashboard' })
    const login = calls.find((call) => call.key === 'POST /api/auth/login')
    expect(await login?.request.clone().json()).toMatchObject({ recoveryCode: 'ABCD-EFGH-JKLM-NPQR' })
  })

  it('shows one generic message for wrong credentials and a lockout message after 3 failures', async () => {
    let answer = 401
    fakeServer({
      'GET /api/auth/session': unauthorized,
      'POST /api/auth/login': () =>
        json(answer, { statusCode: answer, code: 'X', message: 'whatever the server says' }),
    })
    const user = userEvent.setup()
    renderAt('/login')
    await user.type(await screen.findByLabelText('Email'), 'owner@example.com')
    await user.type(screen.getByLabelText('Password'), 'wrong password!')
    await user.type(screen.getByLabelText('Authenticator code'), '000000')

    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText('Invalid email, password or code.')).toBeInTheDocument()

    answer = 429
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText(/blocked for up to 3 hours/)).toBeInTheDocument()
  })

  it('sends the CSRF token on writes after sign-in and returns to the login page on sign-out', async () => {
    const calls = fakeServer({
      'GET /api/auth/session': unauthorized,
      'POST /api/auth/login': () => json(200, session),
      'POST /api/auth/logout': () => new Response(null, { status: 204 }),
    })
    const user = userEvent.setup()
    renderAt('/login')
    await user.type(await screen.findByLabelText('Email'), 'owner@example.com')
    await user.type(screen.getByLabelText('Password'), 'correct horse battery')
    await user.type(screen.getByLabelText('Authenticator code'), '123456')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('heading', { level: 2, name: 'Dashboard' })

    await user.click(screen.getByRole('button', { name: 'Sign out' }))

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Sign in to Learning OS' })).toBeInTheDocument())
    const logout = calls.find((call) => call.key === 'POST /api/auth/logout')
    expect(logout?.request.headers.get('X-CSRF-Token')).toBe('tok-1')
  })

  it('sends the CSRF token on writes after a page reload (session restored from the server)', async () => {
    // A reload empties the store: the token can only come from GET /auth/session.
    const calls = fakeServer({
      'GET /api/auth/session': () => json(200, { ...session, csrfToken: 'tok-after-reload' }),
      'POST /api/auth/logout': () => new Response(null, { status: 204 }),
    })
    const user = userEvent.setup()
    renderAt('/')
    await screen.findByRole('heading', { level: 2, name: 'Dashboard' })

    await user.click(screen.getByRole('button', { name: 'Sign out' }))

    await waitFor(() => expect(calls.some((call) => call.key === 'POST /api/auth/logout')).toBe(true))
    const logout = calls.find((call) => call.key === 'POST /api/auth/logout')
    expect(logout?.request.headers.get('X-CSRF-Token')).toBe('tok-after-reload')
  })
})

describe('setup page', () => {
  it('walks through account, authenticator and recovery codes', async () => {
    const calls = fakeServer({
      'POST /api/auth/register': () =>
        json(201, { secret: 'JBSWY3DPEHPK3PXP', otpauthUri: 'otpauth://totp/x', qrCodeDataUrl: 'data:image/png;base64,AAAA' }),
      'POST /api/auth/totp/confirm': () =>
        json(201, {
          user: { id: 'u1', email: 'owner@example.com' },
          csrfToken: 'tok',
          recoveryCodes: ['AAAA-BBBB-CCCC-DDDD', 'EEEE-FFFF-GGGG-HHHH'],
        }),
    })
    const user = userEvent.setup()
    renderAt('/setup')

    await user.type(screen.getByLabelText('Email'), 'owner@example.com')
    await user.type(screen.getByLabelText(/^Password/), 'correct horse battery')
    await user.type(screen.getByLabelText('Setup token'), 'one-time-token')
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    expect(await screen.findByAltText('QR code for the authenticator app')).toBeInTheDocument()
    expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument()

    await user.type(screen.getByLabelText('6-digit code'), '123456')
    await user.click(screen.getByRole('button', { name: 'Confirm' }))

    expect(await screen.findByText('AAAA-BBBB-CCCC-DDDD')).toBeInTheDocument()
    const continueButton = screen.getByRole('button', { name: 'Continue' })
    expect(continueButton).toBeDisabled() // not until the user says the codes are saved
    await user.click(screen.getByLabelText('I have saved these codes'))
    expect(continueButton).toBeEnabled()

    const confirm = calls.find((call) => call.key === 'POST /api/auth/totp/confirm')
    expect(await confirm?.request.clone().json()).toEqual({
      email: 'owner@example.com',
      password: 'correct horse battery',
      totpCode: '123456',
    })
  })
})
