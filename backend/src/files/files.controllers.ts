import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { uuid } from '../common/zod-helpers.js';
import {
  DownloadQuerySchema,
  StartUploadSchema,
  type DownloadQuery,
  type StartUploadDto,
} from './files.schemas.js';
import { FilesService } from './files.service.js';
import type { ParentKind } from './files.parents.js';

/** Download: 302 to a presigned URL that works like a password for 5 minutes, so nothing may cache it or leak it. */
async function redirectToDownload(
  files: FilesService,
  res: Response,
  parent: ParentKind,
  parentId: string,
  fileId: string,
  query: DownloadQuery,
): Promise<void> {
  const url = await files.downloadUrl(parent, parentId, fileId, query);
  res.status(302);
  res.setHeader('Location', url);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.end();
}

async function completeAndReply(
  files: FilesService,
  res: Response,
  parent: ParentKind,
  parentId: string,
  uploadId: string,
) {
  const { file, created } = await files.complete(parent, parentId, uploadId);
  res.status(created ? 201 : 200);
  return file;
}

// Two thin controllers: the routes differ only in the parent segment.

@Controller('notes/:parentId/files')
export class NoteFilesController {
  constructor(private readonly files: FilesService) {}

  @Get()
  list(@Param('parentId', { schema: uuid }) parentId: string) {
    return this.files.list('notes', parentId);
  }

  @Post('uploads')
  start(
    @Param('parentId', { schema: uuid }) parentId: string,
    @Body({ schema: StartUploadSchema }) dto: StartUploadDto,
  ) {
    return this.files.startUpload('notes', parentId, dto);
  }

  @Post('uploads/:uploadId/complete')
  complete(
    @Param('parentId', { schema: uuid }) parentId: string,
    @Param('uploadId', { schema: uuid }) uploadId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return completeAndReply(this.files, res, 'notes', parentId, uploadId);
  }

  @Delete('uploads/:uploadId')
  @HttpCode(204)
  cancel(
    @Param('parentId', { schema: uuid }) parentId: string,
    @Param('uploadId', { schema: uuid }) uploadId: string,
  ) {
    return this.files.cancel('notes', parentId, uploadId);
  }

  @Get(':fileId/download')
  download(
    @Param('parentId', { schema: uuid }) parentId: string,
    @Param('fileId', { schema: uuid }) fileId: string,
    @Query({ schema: DownloadQuerySchema }) query: DownloadQuery,
    @Res() res: Response,
  ) {
    return redirectToDownload(this.files, res, 'notes', parentId, fileId, query);
  }

  @Delete(':fileId')
  @HttpCode(204)
  remove(
    @Param('parentId', { schema: uuid }) parentId: string,
    @Param('fileId', { schema: uuid }) fileId: string,
  ) {
    return this.files.deleteFile('notes', parentId, fileId);
  }
}

@Controller('resources/:parentId/files')
export class ResourceFilesController {
  constructor(private readonly files: FilesService) {}

  @Get()
  list(@Param('parentId', { schema: uuid }) parentId: string) {
    return this.files.list('resources', parentId);
  }

  @Post('uploads')
  start(
    @Param('parentId', { schema: uuid }) parentId: string,
    @Body({ schema: StartUploadSchema }) dto: StartUploadDto,
  ) {
    return this.files.startUpload('resources', parentId, dto);
  }

  @Post('uploads/:uploadId/complete')
  complete(
    @Param('parentId', { schema: uuid }) parentId: string,
    @Param('uploadId', { schema: uuid }) uploadId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return completeAndReply(this.files, res, 'resources', parentId, uploadId);
  }

  @Delete('uploads/:uploadId')
  @HttpCode(204)
  cancel(
    @Param('parentId', { schema: uuid }) parentId: string,
    @Param('uploadId', { schema: uuid }) uploadId: string,
  ) {
    return this.files.cancel('resources', parentId, uploadId);
  }

  @Get(':fileId/download')
  download(
    @Param('parentId', { schema: uuid }) parentId: string,
    @Param('fileId', { schema: uuid }) fileId: string,
    @Query({ schema: DownloadQuerySchema }) query: DownloadQuery,
    @Res() res: Response,
  ) {
    return redirectToDownload(this.files, res, 'resources', parentId, fileId, query);
  }

  @Delete(':fileId')
  @HttpCode(204)
  remove(
    @Param('parentId', { schema: uuid }) parentId: string,
    @Param('fileId', { schema: uuid }) fileId: string,
  ) {
    return this.files.deleteFile('resources', parentId, fileId);
  }
}
