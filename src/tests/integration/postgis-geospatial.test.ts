import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma, disconnectDatabase } from '../../config/database.js';
import {
  AgencyOperationalStatus,
  AgencyRole,
  DriverCategory,
  DriverOnboardingStatus,
  FuelType,
  GlobalRole,
  JourneyStatus,
  MembershipStatus,
  VehicleCategory,
  VehicleOperationalStatus,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { JourneyDiscoveryService } from '../../modules/journey-discovery/journey-discovery.service.js';
import { JourneyOffersService } from '../../modules/journey-offers/journey-offers.service.js';
import { DevMockMapsProvider } from '../../providers/maps/routing-providers.js';

const runPostgis = process.env['RUN_POSTGIS_TESTS'] === 'true';

describe.skipIf(!runPostgis)('Real PostGIS geospatial discovery & spatial index tests', () => {
  const createdUserIds: string[] = [];
  const createdAgencyIds: string[] = [];
  const createdVehicleIds: string[] = [];
  const createdJourneyIds: string[] = [];

  let indUserId = '';
  let agyUserId = '';
  let indVehicleId = '';
  let agyVehicleId = '';
  let agencyId = '';

  const offersService = new JourneyOffersService(undefined, () => new DevMockMapsProvider('test'));
  const discoveryService = new JourneyDiscoveryService(
    undefined,
    undefined,
    () => new DevMockMapsProvider('test'),
  );

  beforeAll(async () => {
    const indUser = await prisma.user.create({
      data: {
        name: 'PostGIS Ind Driver',
        email: `pgis-ind-${Date.now()}@ishaara.test`,
        globalRole: GlobalRole.INDIVIDUAL_DRIVER,
      },
    });
    indUserId = indUser.id;
    createdUserIds.push(indUserId);

    const indDriver = await prisma.driverProfile.create({
      data: {
        userId: indUserId,
        driverCategory: DriverCategory.INDIVIDUAL,
        isPlatformApproved: true,
        workflowStatus: WorkflowVerificationStatus.APPROVED,
        verificationStatus: VerificationStatus.VERIFIED,
        onboardingStatus: DriverOnboardingStatus.APPROVED,
      },
    });

    const indVeh = await prisma.vehicle.create({
      data: {
        ownerDriverProfileId: indDriver.id,
        registrationNumber: `PGISIND${Date.now().toString().slice(-6)}`,
        category: VehicleCategory.SEDAN,
        manufacturer: 'Toyota',
        model: 'Etios',
        manufacturingYear: 2023,
        seatingCapacity: 4,
        fuelType: FuelType.PETROL,
        verificationStatus: WorkflowVerificationStatus.APPROVED,
        operationalStatus: VehicleOperationalStatus.ACTIVE,
      },
    });
    indVehicleId = indVeh.id;
    createdVehicleIds.push(indVehicleId);

    const agyUser = await prisma.user.create({
      data: {
        name: 'PostGIS Agency Driver',
        email: `pgis-agy-${Date.now()}@ishaara.test`,
      },
    });
    agyUserId = agyUser.id;
    createdUserIds.push(agyUserId);

    const agyDriver = await prisma.driverProfile.create({
      data: {
        userId: agyUserId,
        driverCategory: DriverCategory.AGENCY,
        onboardingStatus: DriverOnboardingStatus.APPROVED,
      },
    });

    const agency = await prisma.agency.create({
      data: {
        name: 'PostGIS Metro Fleet',
        displayName: 'Metro Fleet',
        slug: `pgis-fleet-${Date.now()}`,
        ownerId: agyUserId,
        workflowStatus: WorkflowVerificationStatus.APPROVED,
        verificationStatus: VerificationStatus.VERIFIED,
        operationalStatus: AgencyOperationalStatus.ACTIVE,
      },
    });
    agencyId = agency.id;
    createdAgencyIds.push(agencyId);

    await prisma.agencyMembership.create({
      data: {
        agencyId,
        userId: agyUserId,
        role: AgencyRole.AGENCY_DRIVER,
        status: MembershipStatus.ACTIVE,
      },
    });

    await prisma.agencyDriver.create({
      data: {
        agencyId,
        driverProfileId: agyDriver.id,
        approvalStatus: VerificationStatus.VERIFIED,
        onboardingStatus: DriverOnboardingStatus.APPROVED,
        canPublishJourneys: true,
      },
    });

    const agyVeh = await prisma.vehicle.create({
      data: {
        agencyId,
        registrationNumber: `PGISAGY${Date.now().toString().slice(-6)}`,
        category: VehicleCategory.SUV,
        manufacturer: 'Mahindra',
        model: 'XUV700',
        manufacturingYear: 2024,
        seatingCapacity: 6,
        fuelType: FuelType.DIESEL,
        verificationStatus: WorkflowVerificationStatus.APPROVED,
        operationalStatus: VehicleOperationalStatus.ACTIVE,
      },
    });
    agyVehicleId = agyVeh.id;
    createdVehicleIds.push(agyVehicleId);

    await prisma.vehicleAssignment.create({
      data: {
        vehicleId: agyVehicleId,
        driverProfileId: agyDriver.id,
        agencyId,
        assignedByUserId: agyUserId,
        isActive: true,
      },
    });
  });

  afterAll(async () => {
    if (createdJourneyIds.length > 0) {
      await prisma.journeyOffer.deleteMany({ where: { id: { in: createdJourneyIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { actorId: { in: createdUserIds } } });
    }
    if (createdVehicleIds.length > 0) {
      await prisma.vehicle.deleteMany({ where: { id: { in: createdVehicleIds } } });
    }
    if (createdAgencyIds.length > 0) {
      await prisma.agency.deleteMany({ where: { id: { in: createdAgencyIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await disconnectDatabase();
  });

  it('stores real PostGIS geography columns, returns unified corridor matches, excludes opposite/distant/cancelled/insufficient-seat offers', async () => {
    const departure = new Date(Date.now() + 3600_000 * 6).toISOString();

    // Route: Bengaluru MG Road (12.9756, 77.6066) -> Kempegowda Airport (13.1986, 77.7066)
    const indDraft = await offersService.createDraftJourney({
      actorUserId: indUserId,
      input: {
        vehicleId: indVehicleId,
        origin: { label: 'MG Road', latitude: 12.9756, longitude: 77.6066 },
        destination: { label: 'Airport', latitude: 13.1986, longitude: 77.7066 },
        departureTime: departure,
        publishedSeats: 3,
        farePerSeatMinor: 45000,
        currency: 'INR',
        maxDetourMeters: 5000,
        maxDetourSeconds: 900,
        pickupFlexibilityMeters: 1000,
        dropoffFlexibilityMeters: 1000,
      },
    });
    createdJourneyIds.push(indDraft.id);
    await offersService.publishJourney({ actorUserId: indUserId, journeyId: indDraft.id });

    // Agency journey on same corridor with only 1 seat
    const agyDraft = await offersService.createDraftJourney({
      actorUserId: agyUserId,
      input: {
        vehicleId: agyVehicleId,
        agencyId,
        origin: { label: 'MG Road', latitude: 12.9756, longitude: 77.6066 },
        destination: { label: 'Airport', latitude: 13.1986, longitude: 77.7066 },
        departureTime: departure,
        publishedSeats: 1,
        farePerSeatMinor: 42000,
        currency: 'INR',
        maxDetourMeters: 5000,
        maxDetourSeconds: 900,
        pickupFlexibilityMeters: 1000,
        dropoffFlexibilityMeters: 1000,
      },
    });
    createdJourneyIds.push(agyDraft.id);
    await offersService.publishJourney({ actorUserId: agyUserId, journeyId: agyDraft.id });

    // Opposite-direction journey (Airport -> MG Road) must NOT match MG Road -> Airport search!
    const oppositeDraft = await offersService.createDraftJourney({
      actorUserId: indUserId,
      input: {
        vehicleId: indVehicleId,
        origin: { label: 'Airport', latitude: 13.1986, longitude: 77.7066 },
        destination: { label: 'MG Road', latitude: 12.9756, longitude: 77.6066 },
        departureTime: departure,
        publishedSeats: 3,
        farePerSeatMinor: 45000,
        currency: 'INR',
        maxDetourMeters: 5000,
        maxDetourSeconds: 900,
        pickupFlexibilityMeters: 1000,
        dropoffFlexibilityMeters: 1000,
      },
    });
    createdJourneyIds.push(oppositeDraft.id);
    await offersService.publishJourney({ actorUserId: indUserId, journeyId: oppositeDraft.id });

    // Search along corridor (Hebbal area -> near Airport) for 1 passenger -> Individual + Agency both match, opposite excluded!
    const unifiedRes = await discoveryService.searchJourneys({
      pickup: { latitude: 13.035, longitude: 77.633 },
      destination: { latitude: 13.192, longitude: 77.704 },
      departureTime: departure,
      departureWindowMinutes: 120,
      passengerCount: 1,
      maxPickupDetourMeters: 3000,
      maxDestinationDetourMeters: 3000,
      page: 1,
      limit: 20,
    });
    const ids1 = unifiedRes.items.map((i) => i.journeyId);
    expect(ids1).toContain(indDraft.id);
    expect(ids1).toContain(agyDraft.id);
    expect(ids1).not.toContain(oppositeDraft.id);

    // Search requiring 2 seats excludes the 1-seat agency offer
    const twoSeatRes = await discoveryService.searchJourneys({
      pickup: { latitude: 13.035, longitude: 77.633 },
      destination: { latitude: 13.192, longitude: 77.704 },
      departureTime: departure,
      departureWindowMinutes: 120,
      passengerCount: 2,
      maxPickupDetourMeters: 3000,
      maxDestinationDetourMeters: 3000,
      page: 1,
      limit: 20,
    });
    expect(twoSeatRes.items.map((i) => i.journeyId)).toEqual([indDraft.id]);

    // Search with pickup 20 km outside corridor (Mysuru Road) returns empty
    const outOfCorridorRes = await discoveryService.searchJourneys({
      pickup: { latitude: 12.92, longitude: 77.48 },
      destination: { latitude: 13.192, longitude: 77.704 },
      departureTime: departure,
      departureWindowMinutes: 120,
      passengerCount: 1,
      maxPickupDetourMeters: 3000,
      maxDestinationDetourMeters: 3000,
      page: 1,
      limit: 20,
    });
    expect(outOfCorridorRes.items).toHaveLength(0);

    // Cancel individual journey -> excluded immediately
    const cancelled = await offersService.cancelJourney({
      actorUserId: indUserId,
      journeyId: indDraft.id,
      reason: 'Testing exclusion',
    });
    expect(cancelled.status).toBe(JourneyStatus.CANCELLED);

    const afterCancel = await discoveryService.searchJourneys({
      pickup: { latitude: 13.035, longitude: 77.633 },
      destination: { latitude: 13.192, longitude: 77.704 },
      departureTime: departure,
      departureWindowMinutes: 120,
      passengerCount: 2,
      maxPickupDetourMeters: 3000,
      maxDestinationDetourMeters: 3000,
      page: 1,
      limit: 20,
    });
    expect(afterCancel.items).toHaveLength(0);
  });
});
