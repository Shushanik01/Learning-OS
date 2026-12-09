import { createBrowserRouter, createMemoryRouter } from 'react-router'
import type { RouteObject } from 'react-router'
import { AppLayout } from '../components/AppLayout.tsx'
import { PlaceholderPage } from '../components/PlaceholderPage.tsx'
import { navItems } from './navigation.ts'

export const routes: RouteObject[] = [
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
]

export const createAppRouter = () => createBrowserRouter(routes)

export const createTestRouter = (initialEntries: string[] = ['/']) =>
  createMemoryRouter(routes, { initialEntries })
