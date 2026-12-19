import { ResourcesBrowser } from './ResourcesBrowser.tsx'

/** All resources, with search, filters (including direction) and sorting. */
export function ResourcesPage() {
  return (
    <section>
      <h2>Resources</h2>
      <ResourcesBrowser />
    </section>
  )
}
