import { Body, Controller, Get, Post } from '@nestjs/common';
import { CreatePatternSchema, type CreatePatternDto } from './dsa.schemas.js';
import { PatternsService } from './patterns.service.js';

// Renaming, reordering and deleting a pattern use the topic routes (/api/topics/:id).
@Controller('dsa/patterns')
export class PatternsController {
  constructor(private readonly patterns: PatternsService) {}

  @Get()
  list() {
    return this.patterns.list();
  }

  @Post()
  create(@Body({ schema: CreatePatternSchema }) dto: CreatePatternDto) {
    return this.patterns.create(dto);
  }
}
