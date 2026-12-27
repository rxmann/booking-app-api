import { Global, Module } from '@nestjs/common';
import { CacheService } from './cache.service';
import { RedisService } from './redis.service';
import { SeatAvailabilityService } from './seat-availability.service';

@Global()
@Module({
  providers: [RedisService, CacheService, SeatAvailabilityService],
  exports: [RedisService, CacheService, SeatAvailabilityService],
})
export class RedisModule {}
