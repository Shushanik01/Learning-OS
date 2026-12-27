import { render, waitFor } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { expect } from 'vitest'
import { Provider } from 'react-redux'
import { MemoryRouter } from 'react-router'
import { makeStore } from '../../app/store.ts'
import { setSession } from '../auth/authSlice.ts'
import { CSRF_TOKEN } from '../library/test-utils.tsx'
import { LocationProbe } from './LocationProbe.tsx'
import type { LearningSession } from './sessionsApi.ts'

// Helpers for the sessions tests: a session factory and a render function that knows the URL.

const SE = { id: 'd1', name: 'Software Engineering', slug: 'software-engineering', color: '#3366cc' }

export const directionRef = SE

/** A finished timer session; tests override what they care about. */
export function makeSession(overrides: Partial<LearningSession> = {}): LearningSession {
  return {
    id: 's1',
    type: 'TIMER',
    state: 'COMPLETED',
    direction: SE,
    topic: null,
    title: null,
    notes: null,
    startedAt: new Date(2026, 11, 22, 10, 0).toISOString(),
    endedAt: new Date(2026, 11, 22, 11, 25).toISOString(),
    durationSeconds: 85 * 60,
    pauses: [],
    createdAt: '2026-12-22T10:00:00.000Z',
    updatedAt: '2026-12-22T11:25:00.000Z',
    ...overrides,
  }
}

/** Renders as a signed-in user inside a router that starts at `path`. */
export function renderAt(ui: ReactElement, path = '/') {
  const store = makeStore()
  store.dispatch(setSession({ user: { id: 'u1', email: 'owner@example.com' }, csrfToken: CSRF_TOKEN }))
  return render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[path]}>
        {ui}
        <LocationProbe />
      </MemoryRouter>
    </Provider>,
  )
}

/**
 * Picks an option of a select that is filled from the server. Directions and topics arrive after a
 * request, so the option may not exist yet when the test reaches the select; picking it too early
 * fails with "Value not found in options". This waits for the option first.
 */
export async function pickOption(user: UserEvent, select: HTMLElement, value: string) {
  await waitFor(() => expect(select.querySelector(`option[value="${value}"]`)).not.toBeNull())
  await user.selectOptions(select, value)
}
