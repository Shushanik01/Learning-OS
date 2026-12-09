import { render, screen, within } from '@testing-library/react'
import { Provider } from 'react-redux'
import { RouterProvider } from 'react-router/dom'
import { describe, expect, it } from 'vitest'
import { navItems } from './navigation.ts'
import { createTestRouter } from './router.tsx'
import { makeStore } from './store.ts'

function renderAt(path: string) {
  return render(
    <Provider store={makeStore()}>
      <RouterProvider router={createTestRouter([path])} />
    </Provider>,
  )
}

describe('app routing', () => {
  it('lists the approved sidebar items in order', () => {
    renderAt('/')

    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    const labels = within(nav)
      .getAllByRole('link')
      .map((link) => link.textContent)

    expect(labels).toEqual(navItems.map((item) => item.label))
    expect(labels).toHaveLength(16)
    expect(labels[7]).toBe('Cyber Security')
  })

  it('renders the Dashboard on the index route', () => {
    renderAt('/')

    expect(
      screen.getByRole('heading', { level: 2, name: 'Dashboard' }),
    ).toBeInTheDocument()
  })

  it('renders the matching section for a nested path', () => {
    renderAt('/cyber-security')

    expect(
      screen.getByRole('heading', { level: 2, name: 'Cyber Security' }),
    ).toBeInTheDocument()
  })
})
