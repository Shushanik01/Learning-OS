import { NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { FileRow } from './file-dto.js';

export type Db = PrismaService | Prisma.TransactionClient;

export type ParentKind = 'notes' | 'resources';

/** `update` blocks edits and deletes of the parent, `share` only its deletion, `none` just reads it. */
export type LockMode = 'update' | 'share' | 'none';

export interface NewFile {
  id: string;
  fileName: string;
  storageName: string;
  filePath: string;
  mimeType: string;
  fileSize: bigint;
  checksum: string;
}

/**
 * Everything that differs between a note's files and a resource's files, in
 * one place: the service itself is written once for both parents.
 */
export interface ParentOps {
  readonly kind: ParentKind;
  readonly label: 'note' | 'resource';
  readonly entityType: 'note_file' | 'resource_file';
  readonly notFound: () => NotFoundException;
  /** Column of file_uploads that points at the parent (a constant, never user input). */
  readonly uploadColumn: Prisma.Sql;
  uploadWhere(parentId: string): Prisma.FileUploadWhereInput;
  /** Reads (and locks) the parent row. Null when it does not exist. */
  lockParent(db: Db, parentId: string, mode: LockMode): Promise<{ title: string } | null>;
  listFiles(db: Db, parentId: string): Promise<FileRow[]>;
  findFile(db: Db, parentId: string, fileId: string): Promise<FileRow | null>;
  createFile(db: Db, parentId: string, data: NewFile): Promise<FileRow>;
  deleteFile(db: Db, fileId: string): Promise<void>;
}

const FILE_SELECT = {
  id: true,
  fileName: true,
  storageName: true,
  filePath: true,
  mimeType: true,
  fileSize: true,
  checksum: true,
  uploadedAt: true,
} as const;

const LOCK_CLAUSES = { update: 'FOR UPDATE', share: 'FOR KEY SHARE', none: '' } as const;
const lockClause = (mode: LockMode) => Prisma.raw(LOCK_CLAUSES[mode]);

export const NOTE_PARENT: ParentOps = {
  kind: 'notes',
  label: 'note',
  entityType: 'note_file',
  notFound: () => new NotFoundException('Note not found'),
  uploadColumn: Prisma.raw('note_id'),
  uploadWhere: (parentId) => ({ noteId: parentId }),
  async lockParent(db, parentId, mode) {
    const rows = await db.$queryRaw<{ title: string }[]>(
      Prisma.sql`SELECT title FROM notes WHERE id = ${parentId}::uuid ${lockClause(mode)}`,
    );
    return rows[0] ?? null;
  },
  listFiles: (db, parentId) =>
    db.noteFile.findMany({
      where: { noteId: parentId },
      orderBy: [{ uploadedAt: 'asc' }, { id: 'asc' }],
      select: FILE_SELECT,
    }),
  findFile: (db, parentId, fileId) =>
    db.noteFile.findFirst({ where: { id: fileId, noteId: parentId }, select: FILE_SELECT }),
  createFile: (db, parentId, data) => db.noteFile.create({ data: { noteId: parentId, ...data }, select: FILE_SELECT }),
  async deleteFile(db, fileId) {
    await db.noteFile.delete({ where: { id: fileId } });
  },
};

export const RESOURCE_PARENT: ParentOps = {
  kind: 'resources',
  label: 'resource',
  entityType: 'resource_file',
  notFound: () => new NotFoundException('Resource not found'),
  uploadColumn: Prisma.raw('resource_id'),
  uploadWhere: (parentId) => ({ resourceId: parentId }),
  async lockParent(db, parentId, mode) {
    const rows = await db.$queryRaw<{ title: string }[]>(
      Prisma.sql`SELECT title FROM resources WHERE id = ${parentId}::uuid ${lockClause(mode)}`,
    );
    return rows[0] ?? null;
  },
  listFiles: (db, parentId) =>
    db.resourceFile.findMany({
      where: { resourceId: parentId },
      orderBy: [{ uploadedAt: 'asc' }, { id: 'asc' }],
      select: FILE_SELECT,
    }),
  findFile: (db, parentId, fileId) =>
    db.resourceFile.findFirst({ where: { id: fileId, resourceId: parentId }, select: FILE_SELECT }),
  createFile: (db, parentId, data) =>
    db.resourceFile.create({ data: { resourceId: parentId, ...data }, select: FILE_SELECT }),
  async deleteFile(db, fileId) {
    await db.resourceFile.delete({ where: { id: fileId } });
  },
};

export const PARENTS: Record<ParentKind, ParentOps> = { notes: NOTE_PARENT, resources: RESOURCE_PARENT };
