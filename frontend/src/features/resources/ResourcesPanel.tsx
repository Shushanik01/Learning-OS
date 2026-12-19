import { ResourcesBrowser } from './ResourcesBrowser.tsx'

interface ResourcesPanelProps {
  /** Lists the resources linked to this direction; new resources are linked to it. */
  directionId: string
}

/** The Resources tab of a direction page. */
export function ResourcesPanel({ directionId }: ResourcesPanelProps) {
  return <ResourcesBrowser directionId={directionId} />
}
