import { Module } from '@nestjs/common';
import { DirectionsController } from './directions.controller.js';
import { DirectionsService } from './directions.service.js';
import { TopicsController } from './topics.controller.js';
import { TopicsService } from './topics.service.js';

/**
 * Learning Directions and their Topic hierarchy (SRS 3.1, 3.2).
 * PrismaService and ActivityService come from global modules.
 */
@Module({
  controllers: [DirectionsController, TopicsController],
  providers: [DirectionsService, TopicsService],
})
export class DirectionsModule {}
