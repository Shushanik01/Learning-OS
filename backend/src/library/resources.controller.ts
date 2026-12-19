import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { uuid } from '../common/zod-helpers.js';
import {
  CreateResourceSchema,
  ResourceListQuerySchema,
  UpdateResourceSchema,
  type CreateResourceDto,
  type ResourceListQuery,
  type UpdateResourceDto,
} from './resources.schemas.js';
import { ResourcesService } from './resources.service.js';

@Controller('resources')
export class ResourcesController {
  constructor(private readonly resources: ResourcesService) {}

  @Get()
  list(@Query({ schema: ResourceListQuerySchema }) query: ResourceListQuery) {
    return this.resources.list(query);
  }

  @Get(':id')
  get(@Param('id', { schema: uuid }) id: string) {
    return this.resources.get(id);
  }

  @Post()
  create(@Body({ schema: CreateResourceSchema }) dto: CreateResourceDto) {
    return this.resources.create(dto);
  }

  @Patch(':id')
  update(@Param('id', { schema: uuid }) id: string, @Body({ schema: UpdateResourceSchema }) dto: UpdateResourceDto) {
    return this.resources.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', { schema: uuid }) id: string) {
    return this.resources.remove(id);
  }
}
