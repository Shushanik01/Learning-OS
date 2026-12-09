interface PlaceholderPageProps {
  title: string
}

/** Temporary page body until the feature module for the route is built. */
export function PlaceholderPage({ title }: PlaceholderPageProps) {
  return (
    <section>
      <h2>{title}</h2>
      <p>This section has not been implemented yet.</p>
    </section>
  )
}
