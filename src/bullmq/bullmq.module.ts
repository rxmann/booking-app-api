import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigType } from '@nestjs/config';
import bullmqConfig from '@/config/bullmq.config';

@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [bullmqConfig.KEY],
      useFactory: (config: ConfigType<typeof bullmqConfig>) => ({
        connection: config.connection,
      }),
    }),
  ],
  exports: [BullModule],
})
export class BullMQModule {}
