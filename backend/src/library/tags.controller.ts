import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { uuid } from '../common/zod-helpers.js';
import {
  CreateTagSchema,
  TagListQuerySchema,
  UpdateTagSchema,
  type CreateTagDto,
  type TagListQuery,
  type UpdateTagDto,
} from './tags.schemas.js';
import { TagsService } from './tags.service.js';

@Controller('tags')
export class TagsController {
  constructor(private readonly tags: TagsService) {}

  @Get()
  list(@Query({ schema: TagListQuerySchema }) query: TagListQuery) {
    return this.tags.list(query);
  }

  @Post()
  create(@Body({ schema: CreateTagSchema }) dto: CreateTagDto) {
    return this.tags.create(dto);
  }

  @Patch(':id')
  update(@Param('id', { schema: uuid }) id: string, @Body({ schema: UpdateTagSchema }) dto: UpdateTagDto) {
    return this.tags.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', { schema: uuid }) id: string) {
    return this.tags.remove(id);
  }
}
