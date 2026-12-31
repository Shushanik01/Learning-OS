import { Link } from 'react-router'
import { safeHref } from '../resources/resource-url.ts'
import { DifficultyBadge, StatusBadge } from './badges.tsx'
import type { DsaProblemSummary } from './dsaApi.ts'
import { attemptsText } from './format.ts'
import { PatternChips } from './PatternChips.tsx'
import '../library/lib.css'
import './dsa.css'

export function ProblemRow({ problem }: { problem: DsaProblemSummary }) {
  const href = safeHref(problem.problemUrl)
  return (
    <li className="lib-card dsa-problem">
      <h3>
        <Link to={`/dsa/problems/${encodeURIComponent(problem.id)}`}>{problem.title}</Link>
      </h3>
      <p className="dsa-badges">
        <DifficultyBadge difficulty={problem.difficulty} />
        <StatusBadge status={problem.status} />
        {problem.platform && <span className="dsa-platform">{problem.platform}</span>}
      </p>
      <PatternChips patterns={problem.patterns} />
      <p className="lib-card-meta">
        <span>{attemptsText(problem)}</span>
        {/* Only http(s) addresses become links; noopener keeps the opened page from reaching back to this one. */}
        {href && (
          <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Open problem: ${problem.title} (opens in a new tab)`}>
            Open problem
          </a>
        )}
      </p>
    </li>
  )
}
