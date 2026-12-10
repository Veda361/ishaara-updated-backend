import {
  AgencyOperationalStatus,
  MembershipStatus,
  VehicleOperationalStatus,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { BadRequestError, ForbiddenError } from '../../shared/errors/app-error.js';
import type { JourneyPublishingContext } from './journey-offers.types.js';

export function assertJourneyPublishingEligibility(
  ctx: JourneyPublishingContext,
  requestedSeats: number,
): void {
  const { driverProfile, vehicle, agencyContext } = ctx;

  if (!vehicle.isActive) {
    throw new ForbiddenError('Vehicle is inactive', 'VEHICLE_INACTIVE');
  }

  if (vehicle.verificationStatus !== WorkflowVerificationStatus.APPROVED) {
    throw new ForbiddenError(
      'Unapproved vehicle cannot be used to publish a journey',
      'VEHICLE_NOT_APPROVED',
    );
  }

  if (vehicle.operationalStatus !== VehicleOperationalStatus.ACTIVE) {
    throw new ForbiddenError(
      'Vehicle must be in ACTIVE operational status before publishing a journey',
      'VEHICLE_NOT_OPERATIONAL',
    );
  }

  if (requestedSeats < 1 || requestedSeats > vehicle.seatingCapacity) {
    throw new BadRequestError(
      `publishedSeats (${requestedSeats}) must be between 1 and vehicle seatingCapacity (${vehicle.seatingCapacity})`,
      [],
      'INVALID_SEAT_CAPACITY',
    );
  }

  if (agencyContext) {
    if (!agencyContext.agencyIsActive) {
      throw new ForbiddenError('Agency is inactive', 'AGENCY_INACTIVE');
    }

    if (agencyContext.agencyWorkflowStatus !== WorkflowVerificationStatus.APPROVED) {
      throw new ForbiddenError('Agency is not verified', 'AGENCY_NOT_APPROVED');
    }

    if (agencyContext.agencyOperationalStatus !== AgencyOperationalStatus.ACTIVE) {
      throw new ForbiddenError(
        'Suspended or inactive agency cannot publish journeys',
        'AGENCY_NOT_OPERATIONAL',
      );
    }

    if (
      !agencyContext.membershipIsActive ||
      agencyContext.membershipStatus !== MembershipStatus.ACTIVE
    ) {
      throw new ForbiddenError('Active agency membership is required', 'MEMBERSHIP_INACTIVE');
    }

    if (
      !agencyContext.agencyDriverIsActive ||
      agencyContext.agencyDriverApprovalStatus !== VerificationStatus.VERIFIED
    ) {
      throw new ForbiddenError(
        'Driver is not approved by this agency',
        'AGENCY_DRIVER_NOT_APPROVED',
      );
    }

    if (!agencyContext.canPublishJourneys) {
      throw new ForbiddenError(
        'Driver does not have agency permission to publish journeys',
        'AGENCY_PUBLISH_PERMISSION_DENIED',
      );
    }

    if (vehicle.agencyId !== agencyContext.agencyId) {
      throw new ForbiddenError(
        'Vehicle does not belong to the authorized agency',
        'VEHICLE_AGENCY_MISMATCH',
      );
    }

    if (!agencyContext.hasActiveVehicleAssignment) {
      throw new ForbiddenError(
        'Driver must have an active vehicle assignment for this agency vehicle',
        'VEHICLE_NOT_ASSIGNED',
      );
    }

    return;
  }

  // Individual driver publishing path
  if (
    !driverProfile.isPlatformApproved ||
    driverProfile.workflowStatus !== WorkflowVerificationStatus.APPROVED
  ) {
    throw new ForbiddenError(
      'Individual driver must be platform-approved before publishing journeys',
      'DRIVER_NOT_APPROVED',
    );
  }

  if (vehicle.agencyId !== null || vehicle.ownerDriverProfileId !== driverProfile.id) {
    throw new ForbiddenError(
      'Individual driver can only publish journeys using their own approved vehicle',
      'VEHICLE_OWNERSHIP_DENIED',
    );
  }
}
