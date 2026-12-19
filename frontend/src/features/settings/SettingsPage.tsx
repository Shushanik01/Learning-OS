import { TagsSection } from './TagsSection.tsx'

/**
 * Settings (SRS 13). For now it only holds Tag management (Phase 3);
 * general settings, appearance, notifications and backup come in Phase 9
 * as more sections next to this one.
 */
export function SettingsPage() {
  return (
    <section>
      <h2>Settings</h2>
      <TagsSection />
    </section>
  )
}
