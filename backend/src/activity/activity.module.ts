import { Global, Module } from '@nestjs/common';
import { ActivityService } from './activity.service.js';

/** Global: every feature module records its activity through the same service. */
@Global()
@Module({
  providers: [ActivityService],
  exports: [ActivityService],
})
export class ActivityModule {}
