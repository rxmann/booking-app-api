import { registerAs } from '@nestjs/config';

export default registerAs('bullmq', () => ({
  connection: {
    url: process.env.REDIS_URL ?? 'redis://:devpassword@localhost:6379/0',
  },
}));
