import { Module } from '@nestjs/common';
import { SESSION_CLOCK, systemClock } from './session-clock.js';
import { SessionsController } from './sessions.controller.js';
import { SessionsService } from './sessions.service.js';

/**
 * The study timer, manual sessions and the session history (SRS 4.2, 4.3, 4.5).
 * PrismaService and ActivityService come from global modules.
 */
@Module({
  controllers: [SessionsController],
  providers: [SessionsService, { provide: SESSION_CLOCK, useValue: systemClock }],
})
export class SessionsModule {}
