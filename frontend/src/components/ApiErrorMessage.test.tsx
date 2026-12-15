import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ApiErrorMessage } from './ApiErrorMessage.tsx'

const validation = {
  status: 400,
  data: {
    statusCode: 400,
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    errors: ['name: Too small'],
    requestId: 'req-9',
  },
}

describe('ApiErrorMessage', () => {
  it('shows the message, the problems and the reference as an alert', () => {
    render(<ApiErrorMessage error={validation} />)

    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByText('Validation failed')).toBeInTheDocument()
    expect(screen.getByText('name: Too small')).toBeInTheDocument()
    expect(screen.getByText('Reference: req-9')).toBeInTheDocument()
  })

  it('offers "Try again" only when repeating can help', async () => {
    const onRetry = vi.fn()
    const { rerender } = render(<ApiErrorMessage error={validation} onRetry={onRetry} />)
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()

    rerender(<ApiErrorMessage error={{ status: 'FETCH_ERROR', error: 'x' }} onRetry={onRetry} />)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it('shows safe wording for an unrecognised error', () => {
    render(<ApiErrorMessage error={new Error('secret detail')} />)

    expect(screen.getByText('Something unexpected happened. Please try again.')).toBeInTheDocument()
    expect(screen.queryByText(/secret/)).not.toBeInTheDocument()
  })
})
