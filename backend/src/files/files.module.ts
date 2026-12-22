import { Module } from '@nestjs/common';
import { NoteFilesController, ResourceFilesController } from './files.controllers.js';
import { FilesService } from './files.service.js';
import { StorageDeletionService } from './storage-deletion.service.js';

/**
 * Files of notes and resources (contract: docs/architecture/files-api.md).
 * ObjectStorage comes from the global StorageModule; PrismaService and
 * ActivityService from global modules. StorageDeletionService is exported
 * for LibraryModule: deleting a note or resource queues its pending uploads.
 */
@Module({
  controllers: [NoteFilesController, ResourceFilesController],
  providers: [FilesService, StorageDeletionService],
  exports: [StorageDeletionService],
})
export class FilesModule {}
