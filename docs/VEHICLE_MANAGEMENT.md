# Vehicle Management Architecture

## Supported Ownership Models

1. **Agency-Owned Vehicles:** `agencyId` set, `ownerDriverProfileId = null`. Managed by `AGENCY_OWNER` or `AGENCY_MANAGER` of that agency.
2. **Individual Driver Vehicles:** `agencyId = null`, `ownerDriverProfileId` set to the driver's `DriverProfile.id`. Managed strictly by the owning driver.

## Registration & Validation Rules

- `registrationNumber` is normalized (uppercase, whitespace/hyphens stripped) and validated for 5–15 alphanumeric characters containing letters and digits.
- Duplicate active registrations are blocked in service transactions and enforced at the database level via partial unique index `uniq_active_vehicle_registration`.
- Supported vehicle documents (`POST /api/v1/vehicles/:vehicleId/documents`): `VEHICLE_RC`, `VEHICLE_INSURANCE`, `VEHICLE_PERMIT`, `VEHICLE_FITNESS`.

## Operational Safety & Driver Assignment

- Vehicles start in `verificationStatus = NOT_SUBMITTED` and `operationalStatus = INACTIVE`.
- Activating a vehicle (`operationalStatus = ACTIVE`) or assigning a driver (`POST /api/v1/vehicles/:vehicleId/assign-driver`) is blocked with `403 VEHICLE_NOT_APPROVED` unless `verificationStatus === APPROVED`.
- Agency vehicle driver assignments verify that the target `driverProfileId` holds an active `AgencyDriver` record in the same `agencyId`.
- Reassigning or unassigning a driver closes the prior `VehicleAssignment` (`isActive = false`, `unassignedAt = now()`) rather than deleting rows, preserving complete assignment history.
- Partial unique index `uniq_active_vehicle_assignment` guarantees at most one active driver assignment per vehicle.
