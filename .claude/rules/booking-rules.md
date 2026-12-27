# Booking Rules & Concurrency

## Booking Statuses

```
HOLD       — seats reserved, pending payment (15 min TTL); internal state, not shown to users as "HOLD"
PAID       — payment processed, booking finalised
CANCELLED  — user cancelled (HOLD or PAID)
EXPIRED    — 15-min window passed without payment
```

The HOLD status is an internal implementation detail. From the user's perspective the booking is either "pending payment" (HOLD), "confirmed" (PAID), "cancelled", or "expired". Never expose the HOLD label in UI copy.

## DB-Level Concurrency Guard

`BookingSeat` has `@@unique([screeningId, seatId])` — prevents duplicate seat claims at the database level.
A racing request hits that constraint (Prisma P2002); `PrismaExceptionFilter` returns it as `409 BookingSeat already exists`. The service does not catch it.
