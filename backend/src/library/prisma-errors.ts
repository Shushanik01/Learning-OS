import { Prisma } from '../generated/prisma/client.js';

/** True for a Prisma error with this code, e.g. P2002 (unique) or P2025 (record not found). */
export function isPrismaError(error: unknown, code: string): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;
}
