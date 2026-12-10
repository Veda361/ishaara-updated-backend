# Business Workflows

This document visualizes the core end-to-end ISHAARA domain workflows across the three client applications.

## 1. Passenger Ride Discovery

Passengers enter pickup coordinates, destination coordinates, and departure window; PostGIS searches eligible individual and agency-managed journeys together.

```mermaid
sequenceDiagram
    actor P as Passenger App
    participant API as Express API (/journey-discovery)
    participant PG as PostgreSQL + PostGIS
    participant RD as Redis Cache

    P->>API: Search rides (pickup, destination, departureTime, seats)
    API->>RD: Check short-TTL route/geo cache (optional)
    API->>PG: PostGIS ST_DWithin corridor & stop overlap query
    PG-->>API: Matching Individual + Agency JourneyOffers
    API->>API: Compute fare comparison & filter seat availability
    API-->>P: Unified list of available journeys (individual & agency)
```

## 2. Individual Driver Journey Publication

```mermaid
flowchart LR
    A["Individual Driver Registers & Verifies Phone OTP"] --> B["Submits Licence & Eligible Vehicle"]
    B --> C["Platform Verification & Approval"]
    C --> D["Publishes Planned JourneyOffer (Route, Stops, Seats, Fare)"]
    D --> E["PostGIS Indexes Route & Stops"]
    E --> F["Visible to Passenger Discovery"]
```

## 3. Agency Driver Registration & Authorization

Agency drivers do not use a separate authentication system; they log into the same Driver App and bind to an agency through an invitation and `AgencyDriver` association.

```mermaid
sequenceDiagram
    actor O as Agency Owner Dashboard
    participant API as Backend API
    participant Q as BullMQ (sms-delivery)
    actor D as Driver App

    O->>API: Invite driver by phone number
    API->>API: Create AgencyInvitation (hashed token, expiry)
    API->>Q: Enqueue invitation SMS
    D->>API: Driver logs in via Better Auth Phone OTP
    D->>API: Accept AgencyInvitation
    API->>API: Create AgencyMembership (AGENCY_DRIVER) + AgencyDriver (PENDING)
    O->>API: Approve driver & assign Vehicle
    API-->>D: Authorized to publish agency journeys per agency policy
```

## 4. Booking Lifecycle

```mermaid
stateDiagram-v2
    [*] --> REQUESTED: Passenger submits booking request
    REQUESTED --> ACCEPTED: Driver or authorized agency workflow accepts
    REQUESTED --> REJECTED: Driver rejects request
    REQUESTED --> EXPIRED: BullMQ booking-expiration timeout
    ACCEPTED --> CONFIRMED: Payment webhook verified & seat reservation committed
    ACCEPTED --> CANCELLED: Passenger cancels before payment
    CONFIRMED --> IN_PROGRESS: Driver starts journey
    CONFIRMED --> CANCELLED: Cancellation & refund policy triggered
    IN_PROGRESS --> COMPLETED: Driver completes journey
    COMPLETED --> [*]
```

