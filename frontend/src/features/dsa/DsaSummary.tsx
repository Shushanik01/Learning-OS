import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { formatDuration } from '../sessions/time.ts'
import { DSA_DIFFICULTIES, type DsaSummary as DsaSummaryData, useGetDsaSummaryQuery } from './dsaApi.ts'
import { DIFFICULTY_LABELS, plural } from './labels.ts'
import './dsa.css'

const percentOf = (part: number, whole: number) => (whole === 0 ? 0 : Math.round((100 * part) / whole))

function SummaryLines({ summary }: { summary: DsaSummaryData }) {
  const { attempts } = summary
  const hasAttempts = attempts.total > 0
  return (
    <>
      <div className="dsa-progress">
        <strong>
          {summary.solved} / {summary.totalProblems} solved ({percentOf(summary.solved, summary.totalProblems)}%)
        </strong>
        <progress
          value={summary.solved}
          max={Math.max(summary.totalProblems, 1)}
          aria-label="Solved problems"
        />
      </div>
      <p className="dsa-summary-line">
        {summary.review} to review · {summary.inProgress} in progress · {summary.notStarted} not started
      </p>
      <p className="dsa-summary-line">
        {DSA_DIFFICULTIES.map((difficulty) => {
          const { solved, total } = summary.byDifficulty[difficulty]
          return `${DIFFICULTY_LABELS[difficulty]} ${solved}/${total}`
        }).join(' · ')}
      </p>
      <p className="dsa-summary-line">
        {plural(attempts.total, 'attempt')} · {hasAttempts && summary.successRate !== null ? `${summary.successRate}% success` : '— success'} ·{' '}
        {hasAttempts ? formatDuration(summary.timeSpentSeconds) : '—'}
      </p>
    </>
  )
}

/** The numbers above the tabs (charts come with Analytics, Phase 8). */
export function DsaSummaryPanel() {
  const { data, error, isLoading, refetch } = useGetDsaSummaryQuery()

  return (
    <section className="dsa-summary" aria-label="Progress summary">
      {isLoading && <p role="status">Loading summary…</p>}
      {error && !data && <ApiErrorMessage error={error} onRetry={() => void refetch()} />}
      {data && <SummaryLines summary={data} />}
    </section>
  )
}
