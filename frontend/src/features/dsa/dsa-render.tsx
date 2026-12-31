import { Route, Routes } from 'react-router'
import { renderAt } from '../sessions/sessions-test-utils.tsx'
import { DsaPage } from './DsaPage.tsx'
import { DsaProblemPage } from './DsaProblemPage.tsx'

/** Renders the two DSA routes as a signed-in user, starting at `path`. */
export function renderDsa(path = '/dsa') {
  return renderAt(
    <Routes>
      <Route path="/dsa" element={<DsaPage />} />
      <Route path="/dsa/problems/:problemId" element={<DsaProblemPage />} />
    </Routes>,
    path,
  )
}

export const currentUrl = () => document.querySelector('[data-testid="location"]')?.textContent
