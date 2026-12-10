# Driver Onboarding & Agency Invitation Workflow

## Driver Categories

1. **Individual Driver (`DriverCategory.INDIVIDUAL`)**
   - Initiates onboarding via `POST /api/v1/drivers/onboard`.
   - Uploads KYC documents (`IDENTITY_CARD`, `DRIVING_LICENCE`, `DRIVER_BADGE`) to private storage and submits via `POST /api/v1/drivers/me/documents`.
   - Remains `isPlatformApproved = false` and `globalRole = PASSENGER` until an authorized platform reviewer approves the `VerificationCase`, which atomically sets `isPlatformApproved = true` and promotes `globalRole = INDIVIDUAL_DRIVER`.
2. **Agency Driver (`DriverCategory.AGENCY`)**
   - Invited by an `AGENCY_OWNER` or `AGENCY_MANAGER` via `POST /api/v1/agencies/:agencyId/invitations`.
   - Accepts invitation via `POST /api/v1/invitations/:token/accept`, which atomically creates `AgencyMembership (AGENCY_DRIVER)`, `DriverProfile`, and `AgencyDriver (PENDING)`.
   - Agency owner/manager reviews and approves (`VERIFIED`), rejects, or suspends the driver within the agency via `PATCH /api/v1/agencies/:agencyId/drivers/:driverProfileId/approval`.

## Invitation Token Security

- Tokens are generated using `crypto.randomBytes(32).toString('base64url')` and stored strictly as SHA-256 hashes (`AgencyInvitation.tokenHash`).
- PostgreSQL partial unique index `uniq_pending_agency_invitation_phone` prevents duplicate active `PENDING` invitations per `(agencyId, phoneNumber)`.
- Acceptance verifies that the authenticated user's verified phone number or verified email matches the invitation recipient (`INVITATION_IDENTITY_MISMATCH` on mismatch).
- Acceptance uses an atomic `updateMany` claim inside `prisma.$transaction`, enforcing single-use tokens (`INVITATION_ALREADY_USED`), expiry (`INVITATION_EXPIRED`), and idempotent repeat acceptance by the same accepting user.
- Background BullMQ job (`invitation-expiry`) sweeps stale pending invitations every 15 minutes.
