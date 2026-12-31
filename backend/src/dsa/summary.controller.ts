import { Controller, Get } from '@nestjs/common';
import { SummaryService } from './summary.service.js';

@Controller('dsa/summary')
export class SummaryController {
  constructor(private readonly summary: SummaryService) {}

  @Get()
  get() {
    return this.summary.get();
  }
}
