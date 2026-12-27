import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach } from 'vitest'

// The default of 1 s for findBy* and waitFor is too short when several test files run in parallel on a
// busy machine; a slow answer is not a failure. A test that really hangs still fails after 4 s.
configure({ asyncUtilTimeout: 4000 })

// Globals are disabled, so Testing Library cannot register its own cleanup.
afterEach(() => {
  cleanup()
})
