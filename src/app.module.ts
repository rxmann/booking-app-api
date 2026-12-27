import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { ConfigModule } from '@/config/config.module';
import { CommonModule } from '@/common/common.module';
import { RedisModule } from '@/redis/redis.module';
import { BullMQModule } from '@/bullmq/bullmq.module';
import { PrismaModule } from '@/prisma/prisma.module';
import { AuthModule } from './modules/auth/auth.module.js';
import { MoviesModule } from './modules/movies/movies.module.js';
import { ScreeningsModule } from './modules/screenings/screenings.module.js';
import { BookingsModule } from './modules/bookings/bookings.module.js';
import { TheatresModule } from './modules/theatres/theatres.module.js';
import { AuditoriumsModule } from './modules/auditoriums/auditoriums.module.js';

@Module({
  imports: [
    CommonModule,
    ConfigModule,
    ScheduleModule.forRoot(),
    RedisModule,
    BullMQModule,
    PrismaModule,
    AuthModule,
    MoviesModule,
    ScreeningsModule,
    BookingsModule,
    TheatresModule,
    AuditoriumsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
