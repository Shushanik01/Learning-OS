export interface NavItem {
  /** URL path; the Dashboard is the index route. */
  path: string
  label: string
}

/**
 * Flat sidebar, in the order approved in the SRS
 * (Addendum, "Sidebar --- Updated Order"). Routes are generated from this
 * list, so the sidebar and the router cannot drift apart.
 */
export const navItems: readonly NavItem[] = [
  { path: '/', label: 'Dashboard' },
  { path: '/software-engineering', label: 'Software Engineering' },
  { path: '/ai-engineering', label: 'AI Engineering' },
  { path: '/cloud-devops', label: 'Cloud & DevOps' },
  { path: '/system-design', label: 'System Design' },
  { path: '/cs-fundamentals', label: 'CS Fundamentals' },
  { path: '/dsa', label: 'Data Structures & Algorithms' },
  { path: '/cyber-security', label: 'Cyber Security' },
  { path: '/interview-preparation', label: 'Interview Preparation' },
  { path: '/books-courses', label: 'Books & Courses' },
  { path: '/planner', label: 'Planner' },
  { path: '/reviews', label: 'Reviews & Revision' },
  { path: '/mathematics', label: 'Mathematics' },
  { path: '/computational-thinking', label: 'Computational Thinking' },
  { path: '/analytics', label: 'Analytics' },
  { path: '/settings', label: 'Settings' },
]
