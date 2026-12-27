import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { uuid } from '../common/zod-helpers.js';
import {
  CreateManualSessionSchema,
  SessionListQuerySchema,
  StartSessionSchema,
  StopSessionSchema,
  UpdateSessionSchema,
  type CreateManualSessionDto,
  type SessionListQuery,
  type StartSessionDto,
  type StopSessionDto,
  type UpdateSessionDto,
} from './sessions.schemas.js';
import { SessionsService } from './sessions.service.js';

@Controller('learning-sessions')
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  // Declared before ':id', otherwise "active" would be read as an id.
  @Get('active')
  active() {
    return this.sessions.active();
  }

  @Get()
  list(@Query({ schema: SessionListQuerySchema }) query: SessionListQuery) {
    return this.sessions.list(query);
  }

  @Get(':id')
  get(@Param('id', { schema: uuid }) id: string) {
    return this.sessions.get(id);
  }

  @Post('start')
  start(@Body({ schema: StartSessionSchema }) dto: StartSessionDto) {
    return this.sessions.start(dto);
  }

  @Post(':id/pause')
  @HttpCode(200)
  pause(@Param('id', { schema: uuid }) id: string) {
    return this.sessions.pause(id);
  }

  @Post(':id/resume')
  @HttpCode(200)
  resume(@Param('id', { schema: uuid }) id: string) {
    return this.sessions.resume(id);
  }

  @Post(':id/stop')
  @HttpCode(200)
  stop(@Param('id', { schema: uuid }) id: string, @Body({ schema: StopSessionSchema }) dto: StopSessionDto) {
    return this.sessions.stop(id, dto);
  }

  @Post()
  create(@Body({ schema: CreateManualSessionSchema }) dto: CreateManualSessionDto) {
    return this.sessions.createManual(dto);
  }

  @Patch(':id')
  update(@Param('id', { schema: uuid }) id: string, @Body({ schema: UpdateSessionSchema }) dto: UpdateSessionDto) {
    return this.sessions.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', { schema: uuid }) id: string) {
    return this.sessions.remove(id);
  }
}
