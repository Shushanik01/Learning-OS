import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { normalizeApiError } from '../../services/api-error.ts'
import { DeleteControl } from '../library/DeleteControl.tsx'
import { focusAfterRemoval, useRestoreFocus } from '../library/focus.ts'
import { safeHref } from '../resources/resource-url.ts'
import { AttemptForm } from './AttemptForm.tsx'
import { AttemptItem } from './AttemptItem.tsx'
import { DifficultyBadge } from './badges.tsx'
import {
  DSA_STATUSES,
  type DsaProblem,
  type DsaProblemFields,
  type DsaProblemStatus,
  useDeleteDsaProblemMutation,
  useGetDsaPatternsQuery,
  useGetDsaProblemQuery,
  useUpdateDsaProblemMutation,
} from './dsaApi.ts'
import { plural, STATUS_LABELS } from './labels.ts'
import { PatternChips } from './PatternChips.tsx'
import { ProblemForm } from './ProblemForm.tsx'
import '../library/lib.css'
import './dsa.css'

/** A link to an address from the server: only http(s) becomes clickable, anything else stays text. */
function ExternalLink({ label, url }: { label: string; url: string | null }) {
  const href = safeHref(url)
  if (!url) return null
  return (
    <p className="dsa-link-line">
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer">
          {label}
          <span className="dsa-visually-hidden"> (opens in a new tab)</span>
        </a>
      ) : (
        <span>
          {label}: {url} <em>(not a web link)</em>
        </span>
      )}
    </p>
  )
}

function ProblemDetails({ problem }: { problem: DsaProblem }) {
  const navigate = useNavigate()
  const { data: patterns } = useGetDsaPatternsQuery()
  const [updateProblem] = useUpdateDsaProblemMutation()
  const [deleteProblem] = useDeleteDsaProblemMutation()
  const [editing, setEditing] = useState(false)
  const editButton = useRef<HTMLButtonElement>(null)
  const logHeading = useRef<HTMLHeadingElement>(null)
  useRestoreFocus(editing, editButton)

  // The status the user picked, kept with the problem object it was picked on: it hides the old value
  // while the PATCH and the refetch run, and is dropped as soon as a newer problem arrives.
  const [chosen, setChosen] = useState<{ status: DsaProblemStatus; basedOn: DsaProblem } | null>(null)
  const [saving, setSaving] = useState(false)
  const [statusError, setStatusError] = useState<unknown>(null)
  const [statusNote, setStatusNote] = useState('')
  const shownStatus = chosen && (saving || chosen.basedOn === problem) ? chosen.status : problem.status

  async function changeStatus(status: DsaProblemStatus) {
    setStatusError(null)
    setStatusNote('')
    setChosen({ status, basedOn: problem })
    setSaving(true)
    const result = await updateProblem({ id: problem.id, status })
    setSaving(false)
    if (result.error) {
      setChosen(null)
      setStatusError(result.error)
    } else {
      setStatusNote(`Status changed to ${STATUS_LABELS[status]}.`)
    }
  }

  async function saveEdit(changes: DsaProblemFields) {
    // Nothing was changed: close without a request.
    if (Object.keys(changes).length > 0) {
      const result = await updateProblem({ id: problem.id, ...changes })
      if (result.error) return result.error
    }
    setEditing(false)
  }

  return (
    <>
      <p>
        <Link to="/dsa">Back to problems</Link>
      </p>
      <div className="lib-panel-header">
        <h2 className="dsa-problem-title">{problem.title}</h2>
      </div>

      {editing ? (
        patterns ? (
          <ProblemForm
            label="Edit problem"
            problem={problem}
            patterns={patterns}
            onUpdate={saveEdit}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <p role="status">Loading patterns…</p>
        )
      ) : (
        <div className="dsa-problem-details">
          <p className="dsa-badges">
            <DifficultyBadge difficulty={problem.difficulty} />
            {problem.platform && <span className="dsa-platform">{problem.platform}</span>}
          </p>

          <div className="dsa-status-row">
            <label>
              Status{' '}
              <select
                value={shownStatus}
                // Not `disabled`: that would drop the keyboard focus from the select. A change made
                // while the previous one is still being saved is ignored instead.
                aria-busy={saving}
                onChange={(event) => {
                  if (!saving) void changeStatus(event.target.value as DsaProblemStatus)
                }}
              >
                {DSA_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {STATUS_LABELS[value]}
                  </option>
                ))}
              </select>
            </label>
            {/* A live region that is always in the page, so the change is announced. */}
            <span aria-live="polite" className="dsa-status-note">
              {statusNote}
            </span>
          </div>
          {statusError !== null && <ApiErrorMessage error={statusError} />}

          <PatternChips patterns={problem.patterns} />
          <ExternalLink label="Open problem" url={problem.problemUrl} />
          <ExternalLink label="Open solution" url={problem.solutionUrl} />
          {/* Plain text with its line breaks: nothing is ever parsed as HTML. */}
          {problem.description && <p className="lib-card-text lib-pre">{problem.description}</p>}

          <div className="lib-card-actions">
            <button ref={editButton} type="button" onClick={() => setEditing(true)}>
              Edit
            </button>
            <DeleteControl
              name={problem.title}
              warning={`Delete "${problem.title}" and its ${plural(problem.attempts.length, 'attempt')}?`}
              conflictMessage="This problem could not be deleted right now. Try again in a moment."
              notFoundMessage="This problem was already deleted."
              onDelete={async () => {
                await deleteProblem(problem.id).unwrap()
                navigate('/dsa')
              }}
            />
          </div>
        </div>
      )}

      <section className="dsa-attempts" aria-labelledby="dsa-attempts-heading">
        <h3 id="dsa-attempts-heading">Attempts</h3>
        <h4 ref={logHeading} tabIndex={-1} className="dsa-subheading">
          Log attempt
        </h4>
        <AttemptForm problemId={problem.id} />

        <h4 className="dsa-subheading">History</h4>
        {problem.attempts.length === 0 ? (
          <p className="lib-empty">No attempts yet.</p>
        ) : (
          <ul className="dsa-attempt-list">
            {problem.attempts.map((attempt) => (
              <AttemptItem
                key={attempt.id}
                attempt={attempt}
                onRemoved={(element) => focusAfterRemoval(element, logHeading.current)}
              />
            ))}
          </ul>
        )}
      </section>
    </>
  )
}

/** One problem: its details, the status, and the attempts. */
export function DsaProblemPage() {
  const { problemId = '' } = useParams()
  // currentData (not data): another problem's data is never shown while this one loads.
  const { currentData: problem, error, isLoading, refetch } = useGetDsaProblemQuery(problemId)

  return (
    <section className="dir-page dsa-page dsa-problem-page">
      {isLoading && <p role="status">Loading problem…</p>}
      {error &&
        (normalizeApiError(error).status === 404 ? (
          <div role="alert" className="dsa-not-found">
            <h2>Problem not found</h2>
            <p>It may have been deleted.</p>
            <p>
              <Link to="/dsa">Back to problems</Link>
            </p>
          </div>
        ) : (
          <>
            <p>
              <Link to="/dsa">Back to problems</Link>
            </p>
            <ApiErrorMessage error={error} onRetry={() => void refetch()} />
          </>
        ))}
      {/* Keyed by id so the open forms and the chosen status start fresh for another problem. */}
      {problem && <ProblemDetails key={problem.id} problem={problem} />}
    </section>
  )
}
