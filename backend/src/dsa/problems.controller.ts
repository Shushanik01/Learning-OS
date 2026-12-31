import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { uuid } from '../common/zod-helpers.js';
import {
  CreateProblemSchema,
  ProblemListQuerySchema,
  UpdateProblemSchema,
  type CreateProblemDto,
  type ProblemListQuery,
  type UpdateProblemDto,
} from './dsa.schemas.js';
import { ProblemsService } from './problems.service.js';

@Controller('dsa/problems')
export class ProblemsController {
  constructor(private readonly problems: ProblemsService) {}

  @Get()
  list(@Query({ schema: ProblemListQuerySchema }) query: ProblemListQuery) {
    return this.problems.list(query);
  }

  @Post()
  create(@Body({ schema: CreateProblemSchema }) dto: CreateProblemDto) {
    return this.problems.create(dto);
  }

  @Get(':id')
  get(@Param('id', { schema: uuid }) id: string) {
    return this.problems.get(id);
  }

  @Patch(':id')
  update(@Param('id', { schema: uuid }) id: string, @Body({ schema: UpdateProblemSchema }) dto: UpdateProblemDto) {
    return this.problems.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', { schema: uuid }) id: string) {
    return this.problems.remove(id);
  }
}
