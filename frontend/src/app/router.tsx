import { createBrowserRouter, createMemoryRouter } from 'react-router'
import type { RouteObject } from 'react-router'
import { AppLayout } from '../components/AppLayout.tsx'
import { PlaceholderPage } from '../components/PlaceholderPage.tsx'
import { LoginPage } from '../features/auth/LoginPage.tsx'
import { RequireAuth } from '../features/auth/RequireAuth.tsx'
import { SetupPage } from '../features/auth/SetupPage.tsx'
import { navItems } from './navigation.ts'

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
        children: navItems.map((item) =>
          item.path === '/'
            ? { index: true, element: <PlaceholderPage title={item.label} /> }
            : {
                path: item.path.slice(1),
                element: <PlaceholderPage title={item.label} />,
              },
        ),
      },
    ],
  },
]

export const createAppRouter = () => createBrowserRouter(routes)

export const createTestRouter = (initialEntries: string[] = ['/']) =>
  createMemoryRouter(routes, { initialEntries })
