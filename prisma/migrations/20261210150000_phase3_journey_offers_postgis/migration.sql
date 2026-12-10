-- CreateEnum
CREATE TYPE "JourneyStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'FULL', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "JourneyProviderType" AS ENUM ('INDIVIDUAL', 'AGENCY');

-- CreateTable
CREATE TABLE "journey_offers" (
    "id" UUID NOT NULL,
    "driverProfileId" UUID NOT NULL,
    "agencyId" UUID,
    "vehicleId" UUID NOT NULL,
    "providerType" "JourneyProviderType" NOT NULL,
    "originLabel" TEXT NOT NULL,
    "originLatitude" DOUBLE PRECISION NOT NULL,
    "originLongitude" DOUBLE PRECISION NOT NULL,
    "destinationLabel" TEXT NOT NULL,
    "destinationLatitude" DOUBLE PRECISION NOT NULL,
    "destinationLongitude" DOUBLE PRECISION NOT NULL,
    "originGeog" geography(Point, 4326),
    "destinationGeog" geography(Point, 4326),
    "routeGeog" geography(LineString, 4326),
    "routeGeoJson" JSONB,
    "routePolyline" TEXT,
    "routeDistanceMeters" INTEGER,
    "routeDurationSeconds" INTEGER,
    "routingProviderName" TEXT,
    "departureTime" TIMESTAMP(3) NOT NULL,
    "estimatedArrivalTime" TIMESTAMP(3),
    "totalVehicleCapacity" INTEGER NOT NULL,
    "publishedSeats" INTEGER NOT NULL,
    "reservedSeats" INTEGER NOT NULL DEFAULT 0,
    "availableSeats" INTEGER NOT NULL,
    "farePerSeatMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "maxDetourMeters" INTEGER NOT NULL DEFAULT 5000,
    "maxDetourSeconds" INTEGER NOT NULL DEFAULT 900,
    "pickupFlexibilityMeters" INTEGER NOT NULL DEFAULT 1000,
    "dropoffFlexibilityMeters" INTEGER NOT NULL DEFAULT 1000,
    "status" "JourneyStatus" NOT NULL DEFAULT 'DRAFT',
    "publishedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancellationReason" TEXT,
    "expiredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "journey_offers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "journey_offers_status_idx" ON "journey_offers"("status");

-- CreateIndex
CREATE INDEX "journey_offers_departureTime_idx" ON "journey_offers"("departureTime");

-- CreateIndex
CREATE INDEX "journey_offers_driverProfileId_idx" ON "journey_offers"("driverProfileId");

-- CreateIndex
CREATE INDEX "journey_offers_agencyId_idx" ON "journey_offers"("agencyId");

-- CreateIndex
CREATE INDEX "journey_offers_vehicleId_idx" ON "journey_offers"("vehicleId");

-- CreateIndex
CREATE INDEX "journey_offers_status_departureTime_availableSeats_idx" ON "journey_offers"("status", "departureTime", "availableSeats");

-- AddForeignKey
ALTER TABLE "journey_offers" ADD CONSTRAINT "journey_offers_driverProfileId_fkey" FOREIGN KEY ("driverProfileId") REFERENCES "driver_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journey_offers" ADD CONSTRAINT "journey_offers_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journey_offers" ADD CONSTRAINT "journey_offers_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- PostGIS GIST Spatial Indexes (SRID 4326 geography)
CREATE INDEX "idx_journey_offers_origin_gist" ON "journey_offers" USING GIST ("originGeog");
CREATE INDEX "idx_journey_offers_destination_gist" ON "journey_offers" USING GIST ("destinationGeog");
CREATE INDEX "idx_journey_offers_route_gist" ON "journey_offers" USING GIST ("routeGeog");

-- Seat Capacity & Financial Integrity Constraints
ALTER TABLE "journey_offers"
  ADD CONSTRAINT "chk_journey_offers_seat_capacity"
  CHECK (
    "totalVehicleCapacity" >= 1
    AND "publishedSeats" >= 1
    AND "publishedSeats" <= "totalVehicleCapacity"
    AND "reservedSeats" >= 0
    AND "availableSeats" >= 0
    AND "availableSeats" = ("publishedSeats" - "reservedSeats")
  );

ALTER TABLE "journey_offers"
  ADD CONSTRAINT "chk_journey_offers_non_negative_fare_detour"
  CHECK (
    "farePerSeatMinor" >= 0
    AND "maxDetourMeters" >= 0
    AND "maxDetourSeconds" >= 0
    AND "pickupFlexibilityMeters" >= 0
    AND "dropoffFlexibilityMeters" >= 0
  );
