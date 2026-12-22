import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module.js';
import { LinksService } from './links.service.js';
import { NotesController } from './notes.controller.js';
import { NotesService } from './notes.service.js';
import { ResourcesController } from './resources.controller.js';
import { ResourcesService } from './resources.service.js';
import { TagsController } from './tags.controller.js';
import { TagsService } from './tags.service.js';

/**
 * Notes, Resources and Tags, and their links to directions and topics
 * (SRS 3.3 - 3.5). PrismaService and ActivityService come from global modules.
 */
@Module({
  imports: [FilesModule],
  controllers: [TagsController, NotesController, ResourcesController],
  providers: [LinksService, TagsService, NotesService, ResourcesService],
})
export class LibraryModule {}
