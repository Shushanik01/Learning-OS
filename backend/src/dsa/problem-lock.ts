import type { Prisma } from '../generated/prisma/client.js';
import { dsaError } from './dsa.errors.js';

/**
 * Locks the problem row until the transaction ends (`SELECT ... FOR UPDATE`). Everyone who
 * changes the same problem waits here, so what is read afterwards is never stale; if the row
 * is deleted while this request waits, the lock finds nothing and the answer is 404.
 */
export async function lockProblem(tx: Prisma.TransactionClient, id: string): Promise<void> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM dsa_problems WHERE id = ${id}::uuid FOR UPDATE`;
  if (locked.length === 0) throw dsaError.problemNotFound();
}
