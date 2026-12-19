import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  CreateDirectionSchema,
  IdParam,
  SlugParam,
  UpdateDirectionSchema,
  type CreateDirectionDto,
  type UpdateDirectionDto,
} from './directions.schemas.js';
import { DirectionsService } from './directions.service.js';

@Controller('learning-directions')
export class DirectionsController {
  constructor(private readonly directions: DirectionsService) {}

  @Get()
  list() {
    return this.directions.list();
  }

  // Declared before ':id' so that the path reads as a route of its own.
  @Get('by-slug/:slug')
  getBySlug(@Param('slug', { schema: SlugParam }) slug: string) {
    return this.directions.getBySlug(slug);
  }

  @Get(':id')
  get(@Param('id', { schema: IdParam }) id: string) {
    return this.directions.get(id);
  }

  @Post()
  create(@Body({ schema: CreateDirectionSchema }) dto: CreateDirectionDto) {
    return this.directions.create(dto);
  }

  @Patch(':id')
  update(
    @Param('id', { schema: IdParam }) id: string,
    @Body({ schema: UpdateDirectionSchema }) dto: UpdateDirectionDto,
  ) {
    return this.directions.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', { schema: IdParam }) id: string): Promise<void> {
    await this.directions.remove(id);
  }
}
