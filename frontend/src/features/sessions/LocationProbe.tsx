import { useLocation } from 'react-router'

/** Test helper: shows the current URL, so a test can read the filters back from it. */
export function LocationProbe() {
  const { pathname, search } = useLocation()
  return <output data-testid="location">{pathname + search}</output>
}
