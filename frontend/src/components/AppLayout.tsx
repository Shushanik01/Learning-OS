import { NavLink, Outlet, useNavigate } from 'react-router'
import { navItems } from '../app/navigation.ts'
import { useLogoutMutation } from '../features/auth/authApi.ts'

export function AppLayout() {
  const navigate = useNavigate()
  const [logout, { isLoading }] = useLogoutMutation()

  async function onLogout() {
    const result = await logout()
    if (!result.error) void navigate('/login', { replace: true })
  }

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
        <button type="button" className="sidebar-logout" disabled={isLoading} onClick={() => void onLogout()}>
          Sign out
        </button>
      </nav>
      <main className="content">
        <Outlet />
      </main>
    </div>
  )
}
