import { NavLink, Outlet } from 'react-router'
import { navItems } from '../app/navigation.ts'

export function AppLayout() {
  return (
    <div className="app-shell">
      <nav className="sidebar" aria-label="Main navigation">
        <h1 className="sidebar-title">Learning OS</h1>
        <ul>
          {navItems.map((item) => (
            <li key={item.path}>
              <NavLink to={item.path} end>
                {item.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <main className="content">
        <Outlet />
      </main>
    </div>
  )
}
