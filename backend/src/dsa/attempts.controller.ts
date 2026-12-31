import { Body, Controller, Delete, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { uuid } from '../common/zod-helpers.js';
import { AttemptsService } from './attempts.service.js';
import {
  CreateAttemptSchema,
  UpdateAttemptSchema,
  type CreateAttemptDto,
  type UpdateAttemptDto,
} from './dsa.schemas.js';

// Two path families, so the class has no path of its own: a new attempt hangs under its
// problem, an existing one is reached by its own id.
@Controller('dsa')
export class AttemptsController {
  constructor(private readonly attempts: AttemptsService) {}

  @Post('problems/:id/attempts')
  create(@Param('id', { schema: uuid }) id: string, @Body({ schema: CreateAttemptSchema }) dto: CreateAttemptDto) {
    return this.attempts.create(id, dto);
  }

  @Patch('attempts/:id')
  update(@Param('id', { schema: uuid }) id: string, @Body({ schema: UpdateAttemptSchema }) dto: UpdateAttemptDto) {
    return this.attempts.update(id, dto);
  }

  @Delete('attempts/:id')
  @HttpCode(204)
  remove(@Param('id', { schema: uuid }) id: string) {
    return this.attempts.remove(id);
  }
}
