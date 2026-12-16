# ISHAARA — Phase 7E Stage 2 Completion Report

## Backend Gaps (`GAP-7E-1`, `GAP-7E-2`), Shared Contracts & Typed API Client

**Date:** 2026-12-16  
**Stage:** Phase 7E Stage 2 (Backend Gaps + `@ishaara/shared-types` + `@ishaara/api-client`)  
**Status:** Complete — Ready for Stage 2 Review Gate before Stage 3 (`ishara-web-next` UI/service integration)

---

## 1. Scope Implemented (Stage 2 Only)

In strict accordance with `docs/PHASE_7E_GAP_AUDIT.md` and Stage 2 authorization:

1. **Resolved `GAP-7E-1` — Authoritative Driver Earnings & Ledger Transaction History (`GET /api/v1/settlements/me`):**
   - Extended `SettlementSummaryView` (`src/modules/settlements/settlements.types.ts`) backward-compatibly with:
     - `grossEarningsMinor?: string`
     - `commissionMinor?: string`
     - `netEarningsMinor?: string`
     - `pendingSettlementsMinor?: string`
     - `completedSettlementsMinor?: string`
     - `transactions?: LedgerTransactionView[]`
   - Added `SettlementsService.buildAccountEarningsSummary` (`src/modules/settlements/settlements.service.ts`), shared by `getDriverSettlements` and `getAgencySettlements`, computing:
     - `pendingSettlementsMinor` (`PENDING` + `PROCESSING`) and `completedSettlementsMinor` (`SETTLED`) via `prisma.settlementRecord.groupBy(...)`
     - Paginated `transactions` (`LedgerEntry` + `LedgerJournalEntry`)
     - Database-authoritative SQL totals (`bigint` cast to `::text`) over `ledger_entries` and `ledger_journal_entries` filtered on `lje."referenceType" IN ('PAYMENT_CAPTURE', 'PAYMENT_REFUND')` to compute `netEarningsMinor`, `commissionMinor`, and `grossEarningsMinor = netEarningsMinor + commissionMinor`.
2. **Resolved `GAP-7E-2` — Privacy-Safe Passenger Summary on Driver Booking Requests (`GET /api/v1/bookings/driver/requests`, `GET /api/v1/bookings/:bookingId`):**
   - Updated `BOOKING_DETAIL_INCLUDE` (`src/modules/bookings/bookings.repository.ts`) to select `{ id, name, phoneNumber }` on `passenger` (never `email`).
   - Added optional `passenger?: { displayName: string; contactPhoneMasked: string | null }` to `BookingSummaryDto` (`src/modules/bookings/bookings.types.ts`).
   - Added `formatPassengerDisplayName` (`"First L."`), `maskPhoneNumber` (`"********7890"`), and `CONTACT_ELIGIBLE_BOOKING_STATUSES` (`ACCEPTED`, `CONFIRMED`, `COMPLETED`) in `src/modules/bookings/bookings.service.ts`. `contactPhoneMasked` is strictly `null` while booking status is `PENDING`, `REJECTED`, `CANCELLED`, or `EXPIRED`.
3. **OpenAPI 3.1 Contract Updates:**
   - Updated `/bookings/driver/requests` and `/settlements/me` operation summaries in `src/shared/contracts/openapi.ts`.
4. **Shared TypeScript Contracts & Zod Schemas (`@ishaara/shared-types`):**
   - `packages/shared-types/src/roles.ts`: Added `UploadScope`, `UploadPurpose`, `StorageUploadStatus`, `DriverDocumentType`, `VehicleDocumentType`, `TrackingLifecycleAction`, `SettlementStatus`, `LedgerEntryDirection`.
   - `packages/shared-types/src/models.ts`: Added `PresignedUploadResultDto`, `StorageObjectDto`, `PresignedDownloadResultDto`, `VehicleDocumentDto`, `VehicleAssignmentDto`, updated `VehicleDto`, added `JourneyLocationInputDto`, `CreateJourneyInputDto`, `UpdateJourneyInputDto`, `BookingPassengerSummaryDto`, updated `BookingDto`, and added `SettlementRecordDto`, `LedgerTransactionDto`, `DriverSettlementSummaryDto`.
   - `packages/shared-types/src/contracts.ts`: Added matching Zod schemas (`presignedUploadResultSchema`, `storageObjectSchema`, `presignedDownloadResultSchema`, `driverDocumentTypeSchema`, `vehicleDocumentTypeSchema`, `vehicleDocumentSchema`, `vehicleAssignmentSchema`, `vehicleSchema`, `journeyOfferSchema`, `trackingLifecycleActionSchema`, `settlementStatusSchema`, `settlementRecordSchema`, `ledgerTransactionSchema`, `driverSettlementSummarySchema`) and extended `bookingSummarySchema` with optional `passenger`.
5. **Typed Frontend API Client (`@ishaara/api-client`):**
   - Extended `packages/api-client/src/resources.ts`:
     - `documents`: `presignUpload`, `confirmUpload`, `getDownloadUrl`
     - `drivers`: added `submitDocument` (`DriverVerificationDto`)
     - `vehicles`: added `update`, `submitDocument`, Zod validation on `list`, `getById`, `register`
     - `journeys`: added `getById`, `update`, Zod validation on `listMine`, `listByAgency`, `create`, `publish`, `cancel`
     - `tracking`: added `ingestLocation`, `updateLifecycle`
     - `settlements`: added `getMyDriverSettlements`

No Stage 3+ changes were made to `ishara-web-next`.

---

## 2. Files Changed / Added

### Backend (`ishara-updated-backend`)

- `src/modules/settlements/settlements.types.ts`
- `src/modules/settlements/settlements.service.ts`
- `src/modules/bookings/bookings.types.ts`
- `src/modules/bookings/bookings.repository.ts`
- `src/modules/bookings/bookings.service.ts`
- `src/shared/contracts/openapi.ts`
- `src/tests/integration/phase7e-stage2-contracts.test.ts` _(new)_
- `src/tests/integration/postgres-phase7e-stage2.test.ts` _(new)_
- `docs/PHASE_7E_STAGE_2_COMPLETION_REPORT.md` _(this report)_

### Shared Packages

- `../packages/shared-types/src/roles.ts`
- `../packages/shared-types/src/models.ts`
- `../packages/shared-types/src/contracts.ts`
- `../packages/shared-types/src/__tests__/shared-types.test.ts`
- `../packages/api-client/src/resources.ts`
- `../packages/api-client/src/__tests__/api-client.test.ts`

---

## 3. Verification Results (Observed After Final Code Edits)

| Target                   | Command                                                                                                                                                                          | Result                                                                                                                                                                                                                                                                                               |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@ishaara/shared-types`  | `npm --prefix ../packages/shared-types run typecheck && npm --prefix ../packages/shared-types test && npm --prefix ../packages/shared-types run build`                           | Passed — `tsc --noEmit` 0 errors; `vitest`: 1 test file, **4/4 tests passed**; `tsc -p tsconfig.json` built cleanly                                                                                                                                                                                  |
| `@ishaara/api-client`    | `npm --prefix ../packages/api-client run typecheck && npm --prefix ../packages/api-client test && npm --prefix ../packages/api-client run build`                                 | Passed — `tsc --noEmit` 0 errors; `vitest`: 1 test file, **8/8 tests passed**; `tsc -p tsconfig.json` built cleanly                                                                                                                                                                                  |
| Downstream Frontends     | `npm --prefix ../ishara-web-next run typecheck && npm --prefix ../agency-dashboard run typecheck && npm --prefix ../platform-admin run typecheck`                                | Passed — `tsc --noEmit` 0 errors across all three Next.js apps                                                                                                                                                                                                                                       |
| `ishara-updated-backend` | `npm run format:check && npm run typecheck && npm run lint && npm run build && docker compose -f docker/docker-compose.test.yml up -d --wait && RUN_POSTGIS_TESTS=true npm test` | Passed — Prettier clean, `tsc --noEmit` 0 errors, ESLint 0 errors, production build succeeded, and `vitest`: **33/33 test files passed, 136/136 tests passed** (0 failed, 0 skipped), including `phase7e-stage2-contracts.test.ts` (3/3) and real PostgreSQL `postgres-phase7e-stage2.test.ts` (2/2) |

---

## 4. Next Gate

Per the stage gate rule, execution stops here pending user review/approval before starting **Stage 3 (Driver Document Onboarding in `ishara-web-next`)**.
