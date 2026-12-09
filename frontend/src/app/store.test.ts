import { describe, expect, it } from 'vitest'
import { api } from '../services/api.ts'
import { makeStore } from './store.ts'

describe('store', () => {
  it('registers the RTK Query API reducer', () => {
    const store = makeStore()

    expect(store.getState()).toHaveProperty(api.reducerPath)
  })

  it('creates an independent store per call', () => {
    expect(makeStore()).not.toBe(makeStore())
  })
})
