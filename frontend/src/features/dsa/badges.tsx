import type { DsaAttemptResult, DsaDifficulty, DsaProblemStatus } from './dsaApi.ts'
import { DIFFICULTY_LABELS, RESULT_LABELS, STATUS_LABELS } from './labels.ts'
import './dsa.css'

// The meaning is always in the text; the colour of a badge only supports it.

export function DifficultyBadge({ difficulty }: { difficulty: DsaDifficulty }) {
  return <span className={`dsa-badge dsa-difficulty-${difficulty.toLowerCase()}`}>{DIFFICULTY_LABELS[difficulty]}</span>
}

export function StatusBadge({ status }: { status: DsaProblemStatus }) {
  return <span className={`dsa-badge dsa-status-${status.toLowerCase().replace('_', '-')}`}>{STATUS_LABELS[status]}</span>
}

export function ResultBadge({ result }: { result: DsaAttemptResult }) {
  return <span className={`dsa-badge dsa-result-${result.toLowerCase()}`}>{RESULT_LABELS[result]}</span>
}
