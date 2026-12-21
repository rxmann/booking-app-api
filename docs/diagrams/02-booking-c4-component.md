# Booking Flow — C4 Component Diagram

Component-level view inside the NestJS application.
Shows code-level components and how a booking request flows through them.

```mermaid
C4Component
    title C4 Component — Booking Request Flow (NestJS)

    Person(client, "Client", "Authenticated user\nBearer JWT")

    System_Boundary(nest, "NestJS Application") {

        Container_Boundary(http, "HTTP Layer") {
            Component(ctrl, "BookingsController", "NestJS Controller", "POST /bookings\nApplies JwtGuard\nCalls hold()")
            Component(guard, "JwtGuard", "NestJS Guard", "Validates Bearer token\nAttaches user to request")
        }

        Container_Boundary(booking, "Bookings Module") {
            Component(svc, "BookingsService", "NestJS Service", "assertScreeningBookable()\nassertSeatsBookable()\ncreateHold()")
            Component(redisSvc, "BookingRedisService", "NestJS Service", "reserveSeats() — Lua atomic\nreleaseSeats()\naddAvailableSeats()")
        }

        Container_Boundary(infra, "Infrastructure") {
            Component(prisma, "PrismaService", "Prisma Client", "DB connection\n$transaction()\n$queryRaw()")
            Component(redis, "RedisService", "ioredis Client", "Connection lifecycle\nExposes client: Redis")
            Component(config, "ConfigService", "NestJS Config", "redis.url\njwt.secret\nenv vars")
        }
    }

    SystemDb(postgres, "PostgreSQL", "Booking, BookingSeat\n@@unique(screeningId, seatId)")
    SystemDb(redisdb, "Redis", "screening:{id}:available SET\nseat:{sid}:{id}:hold TTL")
    System_Ext(queue, "BullMQ Queue", "create-hold job\nexpire-hold delayed job")

    %% Request flow
    Rel(client, ctrl, "POST /bookings", "HTTPS / JSON")
    Rel(ctrl, guard, "applies", "decorator")
    Rel(guard, ctrl, "attaches user", "req.user")
    Rel(ctrl, svc, "hold(userId, dto)", "method call")
    Rel(svc, prisma, "assertScreeningBookable()\nassertSeatsBookable()", "DB reads")
    Rel(svc, redisSvc, "reserveSeats()", "method call")
    Rel(redisSvc, redis, "client.eval(lua)", "ioredis")
    Rel(redis, redisdb, "SREM / SET EX", "Redis protocol")
    Rel(svc, queue, "enqueue create-hold", "BullMQ producer")
    Rel(svc, ctrl, "202 + bookingRef", "return")

    %% Infrastructure wiring
    Rel(redis, config, "reads redis.url", "DI")
    Rel(prisma, postgres, "Prisma queries", "TCP")
```
