import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DeleteControl } from './DeleteControl.tsx'

const props = {
  name: 'Graphs.pdf',
  warning: 'Delete it?',
  conflictMessage: 'conflict',
  notFoundMessage: 'gone',
}

describe('DeleteControl', () => {
  it('stops saying "Deleting…" once the delete has succeeded, also if the parent keeps it on screen', async () => {
    const user = userEvent.setup()
    // A resolved delete whose parent does not remove this component (e.g. the list refresh failed).
    render(<DeleteControl {...props} onDelete={async () => undefined} />)

    await user.click(screen.getByRole('button', { name: 'Delete Graphs.pdf' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    expect(await screen.findByRole('button', { name: 'Yes, delete' })).toBeEnabled()
    expect(screen.queryByText('Deleting…')).not.toBeInTheDocument()
  })

  it('shows the hint instead of asking when a delete is known to be refused, and links it to the button', async () => {
    const user = userEvent.setup()
    render(<DeleteControl {...props} blockedHint="Delete its files first." onDelete={async () => undefined} />)

    const button = screen.getByRole('button', { name: 'Delete Graphs.pdf' })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAccessibleDescription('Delete its files first.')
    await user.click(button)
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
  })
})
