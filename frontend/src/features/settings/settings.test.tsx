import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CSRF_TOKEN, TAGS, emptyResponse, fakeServer, json, renderSignedIn } from '../library/test-utils.tsx'
import { SettingsPage } from './SettingsPage.tsx'

afterEach(() => vi.unstubAllGlobals())

describe('SettingsPage', () => {
  it('lists the tags with their note and resource counts', async () => {
    fakeServer({ 'GET /api/tags': () => json(200, TAGS) })
    renderSignedIn(<SettingsPage />)

    expect(screen.getByRole('heading', { level: 2, name: 'Settings' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: 'Tags' })).toBeInTheDocument()
    expect(await screen.findByText('2 notes, 1 resource')).toBeInTheDocument()
    expect(screen.getByText('0 notes, 0 resources')).toBeInTheDocument()
  })

  it('renames a tag inline', async () => {
    const calls = fakeServer({
      'GET /api/tags': () => json(200, TAGS),
      'PATCH /api/tags/tag1': () => json(200, { ...TAGS[0], name: 'Algos' }),
    })
    const user = userEvent.setup()
    renderSignedIn(<SettingsPage />)

    await user.click(await screen.findByRole('button', { name: 'Rename tag Algorithms' }))
    const input = screen.getByLabelText('Name of tag Algorithms')
    await user.clear(input)
    await user.type(input, 'Algos')
    await user.click(screen.getByRole('button', { name: 'Save name for Algorithms' }))

    await waitFor(() => expect(calls.some((call) => call.key === 'PATCH /api/tags/tag1')).toBe(true))
    const patch = calls.find((call) => call.key === 'PATCH /api/tags/tag1')!
    expect(patch.request.headers.get('X-CSRF-Token')).toBe(CSRF_TOKEN)
    expect(await patch.request.clone().json()).toEqual({ name: 'Algos' })
    await waitFor(() => expect(screen.queryByLabelText('Name of tag Algorithms')).not.toBeInTheDocument())
  })

  it('says so when the new name is taken', async () => {
    fakeServer({
      'GET /api/tags': () => json(200, TAGS),
      'PATCH /api/tags/tag1': () => json(409, { statusCode: 409, code: 'CONFLICT', message: 'exists' }),
    })
    const user = userEvent.setup()
    renderSignedIn(<SettingsPage />)

    await user.click(await screen.findByRole('button', { name: 'Rename tag Algorithms' }))
    const input = screen.getByLabelText('Name of tag Algorithms')
    await user.clear(input)
    await user.type(input, 'Career')
    await user.click(screen.getByRole('button', { name: 'Save name for Algorithms' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('A tag with this name already exists.')
    // Still editing, so the user can pick another name.
    expect(screen.getByLabelText('Name of tag Algorithms')).toBeInTheDocument()
  })

  it('saves and clears the colour', async () => {
    const calls = fakeServer({
      'GET /api/tags': () => json(200, TAGS),
      'PATCH /api/tags/tag1': () => json(200, TAGS[0]),
    })
    const user = userEvent.setup()
    renderSignedIn(<SettingsPage />)

    const picker = await screen.findByLabelText('Colour of tag Algorithms')
    expect(picker).toHaveValue('#336699')
    // Nothing is sent while the colour is only being chosen.
    fireEvent.change(picker, { target: { value: '#ff0000' } })
    expect(calls.some((call) => call.request.method === 'PATCH')).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Save colour for Algorithms' }))
    await waitFor(() => expect(calls.filter((call) => call.request.method === 'PATCH')).toHaveLength(1))
    expect(await calls.find((call) => call.request.method === 'PATCH')!.request.clone().json()).toEqual({
      color: '#ff0000',
    })

    await user.click(screen.getByRole('button', { name: 'Clear colour for Algorithms' }))
    await waitFor(() => expect(calls.filter((call) => call.request.method === 'PATCH')).toHaveLength(2))
    expect(await calls.filter((call) => call.request.method === 'PATCH')[1].request.clone().json()).toEqual({
      color: null,
    })
  })

  it('deletes a tag only after a confirmation that says notes and resources stay', async () => {
    const calls = fakeServer({
      'GET /api/tags': () => json(200, TAGS),
      'DELETE /api/tags/tag1': () => emptyResponse(),
    })
    const user = userEvent.setup()
    renderSignedIn(<SettingsPage />)

    await user.click(await screen.findByRole('button', { name: 'Delete tag Algorithms' }))
    const confirmation = screen.getByRole('group', { name: 'Confirm deleting tag Algorithms' })
    expect(within(confirmation).getByText(/notes and resources themselves stay/)).toBeInTheDocument()
    expect(calls.some((call) => call.request.method === 'DELETE')).toBe(false)

    await user.click(within(confirmation).getByRole('button', { name: 'Yes, delete' }))

    await waitFor(() => expect(calls.some((call) => call.key === 'DELETE /api/tags/tag1')).toBe(true))
    expect(calls.find((call) => call.request.method === 'DELETE')!.request.headers.get('X-CSRF-Token')).toBe(CSRF_TOKEN)
  })

  it('asks for a name instead of silently ignoring an empty one', async () => {
    const calls = fakeServer({ 'GET /api/tags': () => json(200, TAGS) })
    const user = userEvent.setup()
    renderSignedIn(<SettingsPage />)

    await user.click(await screen.findByRole('button', { name: 'Rename tag Algorithms' }))
    const input = screen.getByLabelText('Name of tag Algorithms')
    await user.clear(input)
    await user.type(input, '   ')
    await user.click(screen.getByRole('button', { name: 'Save name for Algorithms' }))

    expect(await screen.findByText('Name is required.')).toBeInTheDocument()
    expect(calls.some((call) => call.request.method === 'PATCH')).toBe(false)
  })

  it('moves focus into the rename field and back to Rename on Cancel', async () => {
    fakeServer({ 'GET /api/tags': () => json(200, TAGS) })
    const user = userEvent.setup()
    renderSignedIn(<SettingsPage />)

    await user.click(await screen.findByRole('button', { name: 'Rename tag Algorithms' }))
    expect(screen.getByLabelText('Name of tag Algorithms')).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Rename tag Algorithms' })).toHaveFocus()
  })

  it('moves focus to the delete confirmation, and to the next tag after a delete', async () => {
    fakeServer({
      'GET /api/tags': () => json(200, TAGS),
      'DELETE /api/tags/tag1': () => emptyResponse(),
    })
    const user = userEvent.setup()
    renderSignedIn(<SettingsPage />)

    await user.click(await screen.findByRole('button', { name: 'Delete tag Algorithms' }))
    expect(screen.getByRole('button', { name: 'Yes, delete' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'Rename tag Career' })).toHaveFocus())
  })

  it('shows an empty state', async () => {
    fakeServer({ 'GET /api/tags': () => json(200, []) })
    renderSignedIn(<SettingsPage />)

    expect(await screen.findByText('No tags yet.')).toBeInTheDocument()
  })
})
