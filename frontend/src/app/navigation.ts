export interface NavItem {
  path: string
  label: string
  /**
   * Set on the learning sections: each one shows exactly one fixed Learning
   * Direction, found by this slug (created by a backend migration).
   * `/dsa` has a fixed direction too (`dsa`) but no slug here: it opens its own
   * page (features/dsa) instead of the generic DirectionPage.
   */
  directionSlug?: string
}

/**
 * Flat sidebar, in the order approved in the SRS
 * (Addendum, "Sidebar --- Updated Order"). Routes are generated from this
 * list, so the sidebar and the router cannot drift apart.
 */
export const navItems: readonly NavItem[] = [
  { path: '/', label: 'Dashboard' },
  { path: '/software-engineering', label: 'Software Engineering', directionSlug: 'software-engineering' },
  { path: '/ai-engineering', label: 'AI Engineering', directionSlug: 'ai-engineering' },
  { path: '/cloud-devops', label: 'Cloud & DevOps', directionSlug: 'cloud-devops' },
  { path: '/system-design', label: 'System Design', directionSlug: 'system-design' },
  { path: '/cs-fundamentals', label: 'CS Fundamentals', directionSlug: 'cs-fundamentals' },
  { path: '/dsa', label: 'Data Structures & Algorithms' },
  { path: '/cyber-security', label: 'Cyber Security', directionSlug: 'cyber-security' },
  { path: '/interview-preparation', label: 'Interview Preparation' },
  { path: '/books-courses', label: 'Books & Courses' },
  { path: '/planner', label: 'Planner' },
  { path: '/reviews', label: 'Reviews & Revision' },
  { path: '/mathematics', label: 'Mathematics', directionSlug: 'mathematics' },
  { path: '/computational-thinking', label: 'Computational Thinking', directionSlug: 'computational-thinking' },
  { path: '/analytics', label: 'Analytics' },
  { path: '/settings', label: 'Settings' },
]
