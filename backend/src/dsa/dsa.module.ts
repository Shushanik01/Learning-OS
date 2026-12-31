import { Module } from '@nestjs/common';
import { AttemptsController } from './attempts.controller.js';
import { AttemptsService } from './attempts.service.js';
import { DSA_CLOCK, systemDsaClock } from './dsa-clock.js';
import { PatternsController } from './patterns.controller.js';
import { PatternsService } from './patterns.service.js';
import { ProblemsController } from './problems.controller.js';
import { ProblemsService } from './problems.service.js';
import { SummaryController } from './summary.controller.js';
import { SummaryService } from './summary.service.js';

/**
 * Data Structures & Algorithms: patterns, problems, attempts and the summary (SRS 6).
 * PrismaService and ActivityService come from global modules.
 */
@Module({
  controllers: [SummaryController, PatternsController, ProblemsController, AttemptsController],
  providers: [
    SummaryService,
    PatternsService,
    ProblemsService,
    AttemptsService,
    { provide: DSA_CLOCK, useValue: systemDsaClock },
  ],
})
export class DsaModule {}
