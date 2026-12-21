# Booking Flow — Distributed Architecture

Request flow from client through Redis gate → BullMQ → DB.
Dotted areas mark future payment and notification extensions.

```mermaid
flowchart TD
    Client([Client])

    subgraph API ["API Layer (NestJS)"]
        Controller["BookingsController\nPOST /bookings"]
        RedisGate["BookingRedisService\nLua: atomic SREM"]
    end

    subgraph Redis ["Redis (In-Memory Gate)"]
        AvailSet["screening:{id}:available\nSET of seatIds"]
        HoldKey["seat:{sid}:{seatId}:hold\nTTL 15 min"]
    end

    subgraph Queue ["BullMQ Queue"]
        HoldJob["create-hold job\n{ bookingRef, userId, seatIds }"]
        ExpireJob["expire-hold job\ndelayed 15 min"]
    end

    subgraph Worker ["Queue Worker"]
        CreateWorker["create-hold worker\nconcurrency: N"]
        ExpireWorker["expire-hold worker"]
    end

    subgraph DB ["PostgreSQL"]
        BookingRow["Booking row\nstatus=HOLD"]
        BookingSeatRows["BookingSeat rows\n@@unique screeningId+seatId"]
    end

    %% Happy path
    Client -->|"POST /bookings"| Controller
    Controller --> RedisGate
    RedisGate -->|"SREM seatIds (Lua)"| AvailSet
    AvailSet -->|"seat not in set"| Reject["409 — fast exit\n(no DB hit)"]
    AvailSet -->|"all seats removed"| HoldKey
    RedisGate -->|"202 Accepted\n{ bookingRef }"| Client
    RedisGate -->|"enqueue"| HoldJob

    HoldJob --> CreateWorker
    CreateWorker -->|"prisma.$transaction"| BookingRow
    BookingRow --> BookingSeatRows
    BookingSeatRows -->|"P2002 conflict"| ReleaseRedis["releaseSeats()\nSADD back to available"]
    CreateWorker -->|"schedule delay"| ExpireJob
    ExpireJob --> ExpireWorker
    ExpireWorker -->|"status = EXPIRED"| BookingRow
    ExpireWorker --> ReleaseRedis

    %% Future: Payment
    subgraph FuturePayment ["〚 Future — Payment 〛"]
        PayJob["initiate-payment job"]
        PayWorker["payment worker\n→ Stripe / gateway"]
        ConfirmJob["confirm-booking job"]
        CancelJob["cancel-booking job"]
    end

    CreateWorker -.->|"on hold created"| PayJob
    PayJob -.-> PayWorker
    PayWorker -.->|"success"| ConfirmJob
    PayWorker -.->|"failure / timeout"| CancelJob
    CancelJob -.-> ReleaseRedis

    %% Future: Notifications
    subgraph FutureNotify ["〚 Future — Notifications 〛"]
        SSE["SSE Stream\nGET /screenings/:id/seats/stream"]
        RedisPubSub["Redis Pub/Sub\nseat_held / seat_released"]
    end

    CreateWorker -.->|"publish event"| RedisPubSub
    ExpireWorker -.->|"publish event"| RedisPubSub
    RedisPubSub -.-> SSE
    SSE -.->|"live seat state"| Client

    %% Styles
    classDef gate fill:#fdf3e8,stroke:#d4875a
    classDef infra fill:#f0eaf8,stroke:#8b6bb1
    classDef api fill:#e8f0e8,stroke:#5a9e5a
    classDef future fill:#f5f5f5,stroke:#bbb,stroke-dasharray:5 5
    classDef reject fill:#fdecea,stroke:#c0392b

    class RedisGate,HoldKey,AvailSet gate
    class BookingRow,BookingSeatRows infra
    class Controller,CreateWorker,ExpireWorker api
    class PayJob,PayWorker,ConfirmJob,CancelJob,SSE,RedisPubSub future
    class Reject reject
```
