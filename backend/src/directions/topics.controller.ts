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
  CreateTopicSchema,
  DirectionIdParam,
  IdParam,
  MoveTopicSchema,
  UpdateTopicSchema,
  type CreateTopicDto,
  type MoveTopicDto,
  type UpdateTopicDto,
} from './directions.schemas.js';
import { TopicsService } from './topics.service.js';

// No class-level path: topics are reached both under their direction (list,
// create) and directly by id, as the API contract defines.
@Controller()
export class TopicsController {
  constructor(private readonly topics: TopicsService) {}

  @Get('learning-directions/:directionId/topics')
  list(@Param('directionId', { schema: DirectionIdParam }) directionId: string) {
    return this.topics.listForDirection(directionId);
  }

  @Post('learning-directions/:directionId/topics')
  create(
    @Param('directionId', { schema: DirectionIdParam }) directionId: string,
    @Body({ schema: CreateTopicSchema }) dto: CreateTopicDto,
  ) {
    return this.topics.create(directionId, dto);
  }

  @Get('topics/:id')
  get(@Param('id', { schema: IdParam }) id: string) {
    return this.topics.get(id);
  }

  @Patch('topics/:id')
  update(
    @Param('id', { schema: IdParam }) id: string,
    @Body({ schema: UpdateTopicSchema }) dto: UpdateTopicDto,
  ) {
    return this.topics.update(id, dto);
  }

  @Post('topics/:id/move')
  @HttpCode(200)
  move(
    @Param('id', { schema: IdParam }) id: string,
    @Body({ schema: MoveTopicSchema }) dto: MoveTopicDto,
  ) {
    return this.topics.move(id, dto);
  }

  @Delete('topics/:id')
  @HttpCode(204)
  async remove(@Param('id', { schema: IdParam }) id: string): Promise<void> {
    await this.topics.remove(id);
  }
}
