import { Module } from '@nestjs/common';
import { ConfigModule as NestConfigModule } from '@nestjs/config';
import jwtConfig from './jwt.config.js';
import redisConfig from './redis.config.js';
import bullmqConfig from './bullmq.config.js';

@Module({
  imports: [
    NestConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      load: [jwtConfig, redisConfig, bullmqConfig],
    }),
  ],
})
export class ConfigModule {}
