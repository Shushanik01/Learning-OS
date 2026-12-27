import { Prisma } from '../generated/prisma/client.js';

/**
 * What PostgreSQL said, as far as Prisma passes it on.
 *
 * Prisma 7 with the pg driver adapter does not give the SQLSTATE as its own error code for
 * every violation. It wraps the driver error in `meta.driverAdapterError.cause`:
 *   - unique violation (23505)     -> P2002, cause.constraint.index = the index name
 *   - exclusion violation (23P01)  -> P2039 (a model call) or P2010 (raw SQL); the constraint
 *                                     name is only inside cause.originalMessage
 *   - foreign key violation (23503) -> P2003
 * So the stable way to recognise a constraint is "SQLSTATE + constraint name", read from here.
 */
export interface DbViolation {
  /** SQLSTATE, e.g. `23505`, or undefined when the driver did not report one. */
  sqlState: string | undefined;
  /** Constraint or index name, when it could be found. */
  constraint: string | undefined;
}

interface AdapterCause {
  originalCode?: unknown;
  originalMessage?: unknown;
  constraint?: { index?: unknown; name?: unknown };
}

export function dbViolationOf(error: unknown): DbViolation | undefined {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return undefined;
  const meta = error.meta as { driverAdapterError?: { cause?: AdapterCause } } | undefined;
  const cause = meta?.driverAdapterError?.cause;
  if (cause === undefined) return undefined;

  const message = typeof cause.originalMessage === 'string' ? cause.originalMessage : '';
  const named = cause.constraint?.index ?? cause.constraint?.name;
  // PostgreSQL quotes the name in its message: ... violates exclusion constraint "name"
  const quoted = /constraint "([^"]+)"/.exec(message)?.[1];
  return {
    sqlState: typeof cause.originalCode === 'string' ? cause.originalCode : undefined,
    constraint: typeof named === 'string' ? named : quoted,
  };
}

/**
 * Prisma P2028 (transaction timed out) and P2034 (write conflict or deadlock): the work did not
 * fail for a reason of its own, so the client can simply try again.
 */
export function isTransactionConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.code === 'P2028' || error.code === 'P2034')
  );
}

/** True when the error is this SQLSTATE on this constraint (or index). */
export function isDbViolation(error: unknown, sqlState: string, constraint: string): boolean {
  const violation = dbViolationOf(error);
  return violation?.sqlState === sqlState && violation.constraint === constraint;
}
