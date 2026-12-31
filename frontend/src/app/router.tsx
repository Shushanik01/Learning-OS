import { createBrowserRouter, createMemoryRouter } from 'react-router'
import type { RouteObject } from 'react-router'
import { AppLayout } from '../components/AppLayout.tsx'
import { PlaceholderPage } from '../components/PlaceholderPage.tsx'
import { LoginPage } from '../features/auth/LoginPage.tsx'
import { RequireAuth } from '../features/auth/RequireAuth.tsx'
import { SetupPage } from '../features/auth/SetupPage.tsx'
import { DirectionPage } from '../features/directions/DirectionPage.tsx'
import { DsaPage } from '../features/dsa/DsaPage.tsx'
import { DsaProblemPage } from '../features/dsa/DsaProblemPage.tsx'
import { NotesPage } from '../features/notes/NotesPage.tsx'
import { ResourcesPage } from '../features/resources/ResourcesPage.tsx'
import { SessionsPage } from '../features/sessions/SessionsPage.tsx'
import { SettingsPage } from '../features/settings/SettingsPage.tsx'
import { type NavItem, navItems } from './navigation.ts'

/** The page a sidebar item opens. Sections without a module yet show a placeholder. */
function pageFor(item: NavItem) {
  if (item.directionSlug !== undefined) {
    // key: a new page instance per section, so no state leaks between directions.
    return <DirectionPage key={item.directionSlug} slug={item.directionSlug} title={item.label} />
  }
  if (item.path === '/dsa') return <DsaPage />
  if (item.path === '/settings') return <SettingsPage />
  return <PlaceholderPage title={item.label} />
}

export const routes: RouteObject[] = [
  { path: '/login', element: <LoginPage /> },
  { path: '/setup', element: <SetupPage /> },
  {
    // Everything below needs a signed-in user.
    element: <RequireAuth />,
    children: [
      {
        path: '/',
        element: <AppLayout />,
        children: [
          ...navItems.map((item) =>
            item.path === '/'
              ? { index: true, element: pageFor(item) }
              : { path: item.path.slice(1), element: pageFor(item) },
          ),
          // Not in the sidebar (its order is fixed by the SRS); reached from links.
          { path: 'notes', element: <NotesPage /> },
          { path: 'resources', element: <ResourcesPage /> },
          { path: 'sessions', element: <SessionsPage /> },
          { path: 'dsa/problems/:problemId', element: <DsaProblemPage /> },
        ],
      },
    ],
  },
]

export const createAppRouter = () => createBrowserRouter(routes)

export const createTestRouter = (initialEntries: string[] = ['/']) =>
  createMemoryRouter(routes, { initialEntries })
