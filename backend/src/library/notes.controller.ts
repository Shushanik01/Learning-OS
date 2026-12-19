import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { uuid } from '../common/zod-helpers.js';
import {
  CreateNoteSchema,
  NoteListQuerySchema,
  UpdateNoteSchema,
  type CreateNoteDto,
  type NoteListQuery,
  type UpdateNoteDto,
} from './notes.schemas.js';
import { NotesService } from './notes.service.js';

@Controller('notes')
export class NotesController {
  constructor(private readonly notes: NotesService) {}

  @Get()
  list(@Query({ schema: NoteListQuerySchema }) query: NoteListQuery) {
    return this.notes.list(query);
  }

  @Get(':id')
  get(@Param('id', { schema: uuid }) id: string) {
    return this.notes.get(id);
  }

  @Post()
  create(@Body({ schema: CreateNoteSchema }) dto: CreateNoteDto) {
    return this.notes.create(dto);
  }

  @Patch(':id')
  update(@Param('id', { schema: uuid }) id: string, @Body({ schema: UpdateNoteSchema }) dto: UpdateNoteDto) {
    return this.notes.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', { schema: uuid }) id: string) {
    return this.notes.remove(id);
  }
}
