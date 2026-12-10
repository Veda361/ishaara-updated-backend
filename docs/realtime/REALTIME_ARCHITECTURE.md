# Realtime Architecture (Socket.IO + Redis Adapter)

ISHAARA uses Socket.IO for low-latency booking state updates, live driver location streaming, and SOS incident broadcasts.

## Multi-Instance Event Flow

```mermaid
sequenceDiagram
    participant MOD as Domain Service (API Instance A)
    participant IO_A as Socket.IO Server A
    participant RD as Redis Pub/Sub Adapter
    participant IO_B as Socket.IO Server B
    participant CLI as Authenticated Client (Room Member)

    CLI->>IO_B: Handshake (Session Cookie / Headers)
    IO_B->>IO_B: socket-auth verifies Better Auth session
    IO_B->>IO_B: Auto-join user:{userId}
    CLI->>IO_B: emit("room:join", "agency:{agencyId}")
    IO_B->>IO_B: authorizeRoomJoin() checks AgencyMembership
    IO_B-->>CLI: ack({ ok: true })
    MOD->>IO_A: Emit versioned event (e.g., booking.confirmed.v1)
    IO_A->>RD: Publish room broadcast
    RD->>IO_B: Deliver to subscribed instance
    IO_B-->>CLI: Push event payload
```

## Room Naming & Fail-Closed Authorization

| Room Pattern          | Authorization Rule                                                       |
| --------------------- | ------------------------------------------------------------------------ |
| `user:{userId}`       | Automatically joined; manual join allowed only when `user.id === userId` |
| `driver:{driverId}`   | Allowed only when user owns the `DriverProfile`                          |
| `agency:{agencyId}`   | Allowed only when user has an active `AgencyMembership` for `agencyId`   |
| `journey:{journeyId}` | Fail-closed until Phase 2 journey participant verification is active     |
| `booking:{bookingId}` | Fail-closed until Phase 2 booking participant verification is active     |
| `sos:{incidentId}`    | Fail-closed until Phase 3 SOS responder verification is active           |

## Versioned Event Contracts (`src/realtime/events/event-contracts.ts`)

- `journey.published.v1`
- `journey.updated.v1`
- `booking.requested.v1`
- `booking.accepted.v1`
- `booking.confirmed.v1`
- `booking.cancelled.v1`
- `driver.location.updated.v1`
- `journey.started.v1`
- `journey.completed.v1`
- `payment.succeeded.v1`
- `sos.activated.v1`
