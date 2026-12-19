import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CSRF_TOKEN, TAGS, fakeServer, json, renderSignedIn } from '../library/test-utils.tsx'
import { TagPicker } from './TagPicker.tsx'

/** Holds the selection like a parent form would, and prints it so tests can read it. */
function Harness({ initial = [] }: { initial?: string[] }) {
  const [value, setValue] = useState<string[]>(initial)
  return (
    <>
      <TagPicker value={value} onChange={setValue} />
      <output aria-label="selected ids">{value.join(',')}</output>
    </>
  )
}

const created = { id: 'tag9', name: 'New topic', color: null, createdAt: '2026-03-01T00:00:00.000Z', noteCount: 0, resourceCount: 0 }

afterEach(() => vi.unstubAllGlobals())

describe('TagPicker', () => {
  it('searches over the existing tags', async () => {
    fakeServer({ 'GET /api/tags': () => json(200, TAGS) })
    const user = userEvent.setup()
    renderSignedIn(<Harness />)

    await screen.findByRole('checkbox', { name: 'Algorithms' })
    await user.type(screen.getByLabelText('Search or create a tag'), 'car')

    expect(screen.queryByRole('checkbox', { name: 'Algorithms' })).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Career' })).toBeInTheDocument()
  })

  it('selects and removes a tag', async () => {
    fakeServer({ 'GET /api/tags': () => json(200, TAGS) })
    const user = userEvent.setup()
    renderSignedIn(<Harness />)

    await user.click(await screen.findByRole('checkbox', { name: 'Algorithms' }))
    expect(screen.getByLabelText('selected ids')).toHaveTextContent('tag1')

    await user.click(screen.getByRole('button', { name: 'Remove tag Algorithms' }))
    expect(screen.getByLabelText('selected ids')).toHaveTextContent('')
  })

  it('creates a tag inline and selects it', async () => {
    const calls = fakeServer({
      'GET /api/tags': () => json(200, TAGS),
      'POST /api/tags': () => json(201, created),
    })
    const user = userEvent.setup()
    renderSignedIn(<Harness />)
    await screen.findByRole('checkbox', { name: 'Algorithms' })

    await user.type(screen.getByLabelText('Search or create a tag'), 'New topic')
    await user.click(screen.getByRole('button', { name: 'Create tag "New topic"' }))

    await waitFor(() => expect(screen.getByLabelText('selected ids')).toHaveTextContent('tag9'))
    const post = calls.find((call) => call.key === 'POST /api/tags')!
    expect(post.request.headers.get('X-CSRF-Token')).toBe(CSRF_TOKEN)
    expect(await post.request.clone().json()).toEqual({ name: 'New topic' })
    expect(screen.getByRole('button', { name: 'Remove tag New topic' })).toBeInTheDocument()
  })

  it('creates the tag on Enter without submitting the surrounding form', async () => {
    const submitted = vi.fn((event: { preventDefault: () => void }) => event.preventDefault())
    const calls = fakeServer({
      'GET /api/tags': () => json(200, TAGS),
      'POST /api/tags': () => json(201, created),
    })
    const user = userEvent.setup()
    renderSignedIn(
      <form onSubmit={submitted}>
        <Harness />
      </form>,
    )
    await screen.findByRole('checkbox', { name: 'Algorithms' })

    await user.type(screen.getByLabelText('Search or create a tag'), 'New topic{Enter}')

    await waitFor(() => expect(calls.some((call) => call.key === 'POST /api/tags')).toBe(true))
    expect(submitted).not.toHaveBeenCalled()
  })

  it('appends the new tag to the newest selection when the user ticked another tag meanwhile', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    fakeServer({
      'GET /api/tags': () => json(200, TAGS),
      'POST /api/tags': async () => {
        await gate
        return json(201, created)
      },
    })
    const user = userEvent.setup()
    renderSignedIn(<Harness />)
    await screen.findByRole('checkbox', { name: 'Algorithms' })

    await user.type(screen.getByLabelText('Search or create a tag'), 'New topic')
    await user.click(screen.getByRole('button', { name: 'Create tag "New topic"' }))
    // The POST is still in flight; the user ticks another tag.
    await user.clear(screen.getByLabelText('Search or create a tag'))
    await user.click(await screen.findByRole('checkbox', { name: 'Career' }))
    release()

    await waitFor(() => expect(screen.getByLabelText('selected ids')).toHaveTextContent('tag2,tag9'))
  })

  it('shows a selected tag that no longer exists as removable', async () => {
    fakeServer({ 'GET /api/tags': () => json(200, TAGS) })
    const user = userEvent.setup()
    renderSignedIn(<Harness initial={['ghost']} />)

    await user.click(await screen.findByRole('button', { name: 'Remove unknown tag' }))

    expect(screen.getByLabelText('selected ids')).toHaveTextContent('')
    expect(screen.queryByRole('button', { name: 'Remove unknown tag' })).not.toBeInTheDocument()
  })

  it('offers no "Create" button for a name that already exists', async () => {
    fakeServer({ 'GET /api/tags': () => json(200, TAGS) })
    const user = userEvent.setup()
    renderSignedIn(<Harness />)
    await screen.findByRole('checkbox', { name: 'Algorithms' })

    await user.type(screen.getByLabelText('Search or create a tag'), 'algorithms')

    expect(screen.queryByRole('button', { name: /Create tag/ })).not.toBeInTheDocument()
  })

  it('shows a friendly message when the server answers 409', async () => {
    fakeServer({
      'GET /api/tags': () => json(200, TAGS),
      'POST /api/tags': () => json(409, { statusCode: 409, code: 'CONFLICT', message: 'Tag exists' }),
    })
    const user = userEvent.setup()
    renderSignedIn(<Harness />)
    await screen.findByRole('checkbox', { name: 'Algorithms' })

    await user.type(screen.getByLabelText('Search or create a tag'), 'Brand new')
    await user.click(screen.getByRole('button', { name: 'Create tag "Brand new"' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('A tag with this name already exists.')
    expect(screen.getByLabelText('selected ids')).toHaveTextContent('')
  })
})
