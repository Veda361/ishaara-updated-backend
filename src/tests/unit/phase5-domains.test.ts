import { describe, expect, it } from 'vitest';
import { SosIncidentStatus, SupportTicketStatus } from '../../generated/prisma/enums.js';
import { sanitizeMessageContent } from '../../modules/messaging/messaging.service.js';
import { resolveRatingDirectionAndRatee } from '../../modules/ratings/ratings.service.js';
import { assertValidSosTransition } from '../../modules/sos/sos-state-machine.js';
import { assertValidSupportTicketTransition } from '../../modules/support/support-state-machine.js';
import {
  computeRouteGeometryRemainingDistanceMeters,
  TrackingEtaService,
} from '../../modules/tracking/eta.service.js';
import { ingestLocationSchema } from '../../modules/tracking/tracking.schema.js';
import {
  assertLocationTimestampFreshness,
  assertMovementConsistency,
} from '../../modules/tracking/tracking.service.js';
import { DisabledMapsProvider } from '../../providers/maps/maps.provider.js';
import { DevMockMapsProvider } from '../../providers/maps/routing-providers.js';
import { BadRequestError, ConflictError, ForbiddenError } from '../../shared/errors/app-error.js';

describe('Phase 5 Tracking, Messaging, SOS, Ratings & Support Unit Tests', () => {
  describe('GPS Validation, Freshness & Anti-Spoofing Movement Consistency', () => {
    it('rejects null island (0,0), out-of-bounds coords, and accuracy > 2000m', () => {
      const zero = ingestLocationSchema.safeParse({
        journeyId: '11111111-1111-4111-8111-111111111111',
        latitude: 0,
        longitude: 0,
      });
      expect(zero.success).toBe(false);

      const badAcc = ingestLocationSchema.safeParse({
        journeyId: '11111111-1111-4111-8111-111111111111',
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 5000,
      });
      expect(badAcc.success).toBe(false);
    });

    it('rejects stale or future location timestamps', () => {
      const now = new Date('2026-12-10T10:00:00.000Z');
      expect(() => {
        assertLocationTimestampFreshness(new Date('2026-12-10T09:50:00.000Z'), now, 120);
      }).toThrow(BadRequestError);

      expect(() => {
        assertLocationTimestampFreshness(new Date('2026-12-10T10:05:00.000Z'), now, 120);
      }).toThrow(BadRequestError);

      expect(() => {
        assertLocationTimestampFreshness(new Date('2026-12-10T09:59:30.000Z'), now, 120);
      }).not.toThrow();
    });

    it('rejects out-of-order updates and implausible speed jumps (>220 km/h)', () => {
      const t0 = new Date('2026-12-10T10:00:00.000Z');
      const t1 = new Date('2026-12-10T10:00:10.000Z'); // 10 seconds later

      // 130km Bengaluru -> Mysuru jump in 10 seconds => impossible speed
      expect(() => {
        assertMovementConsistency(
          { latitude: 12.9716, longitude: 77.5946, recordedAt: t0 },
          { latitude: 12.2958, longitude: 76.6394, recordedAt: t1 },
        );
      }).toThrow(BadRequestError);

      // Out-of-order timestamp
      expect(() => {
        assertMovementConsistency(
          { latitude: 12.9716, longitude: 77.5946, recordedAt: t1 },
          { latitude: 12.972, longitude: 77.595, recordedAt: t0 },
        );
      }).toThrow(BadRequestError);

      // Normal 150m move in 10s (~54 km/h)
      expect(() => {
        assertMovementConsistency(
          { latitude: 12.9716, longitude: 77.5946, recordedAt: t0 },
          { latitude: 12.9728, longitude: 77.595, recordedAt: t1 },
        );
      }).not.toThrow();
    });
  });

  describe('Route Progress & Approximate ETA', () => {
    it('computes approximate ETA via MapsProvider or saved GeoJSON geometry, never fabricating without geometry', async () => {
      const noOpCache = {
        getLatestLocation: () => Promise.resolve(null),
        setLatestLocation: () => Promise.resolve(),
        shouldPersistHistoryPoint: () => Promise.resolve(true),
        markHistoryPointPersisted: () => Promise.resolve(),
        getCachedEta: () => Promise.resolve(null),
        setCachedEta: () => Promise.resolve(),
      };

      const disabledEtaService = new TrackingEtaService(
        () => new DisabledMapsProvider(),
        noOpCache,
      );

      // No geometry and disabled provider => null (never fabricates ETA)
      const none = await disabledEtaService.computeApproximateEta({
        journeyId: 'j-1',
        current: { latitude: 12.9716, longitude: 77.5946 },
        destination: { latitude: 12.2958, longitude: 76.6394 },
        routeGeoJson: null,
        baseRouteDistanceMeters: null,
        baseRouteDurationSeconds: null,
      });
      expect(none).toBeNull();

      // Saved route geometry yields approximate ETA marked isApproximate=true
      const geomDist = computeRouteGeometryRemainingDistanceMeters(
        { latitude: 12.9716, longitude: 77.5946 },
        {
          type: 'LineString',
          coordinates: [
            [77.5946, 12.9716],
            [77.1, 12.6],
            [76.6394, 12.2958],
          ],
        },
      );
      expect(geomDist).toBeGreaterThan(100_000);

      const mockMapsService = new TrackingEtaService(
        () => new DevMockMapsProvider('test'),
        noOpCache,
      );
      const mockEta = await mockMapsService.computeApproximateEta({
        journeyId: 'j-2',
        current: { latitude: 12.9716, longitude: 77.5946 },
        destination: { latitude: 12.2958, longitude: 76.6394 },
        routeGeoJson: null,
        baseRouteDistanceMeters: 140_000,
        baseRouteDurationSeconds: 9_000,
      });
      expect(mockEta?.isApproximate).toBe(true);
      expect(mockEta?.remainingDistanceMeters).toBeGreaterThan(0);
    });
  });

  describe('Messaging Sanitization & Security', () => {
    it('escapes HTML entities and blocks scripts, control chars, and leaked tokens', () => {
      expect(sanitizeMessageContent('Pickup near Gate #3 & ATM <ok>')).toBe(
        'Pickup near Gate #3 &amp; ATM &lt;ok&gt;',
      );

      expect(() => sanitizeMessageContent('<script>alert(1)</script>')).toThrow(BadRequestError);
      expect(() => sanitizeMessageContent('javascript:alert(1)')).toThrow(BadRequestError);
      expect(() => sanitizeMessageContent('Use my key rzp_live_abc123456')).toThrow(
        BadRequestError,
      );
      expect(() =>
        sanitizeMessageContent('Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abcdef'),
      ).toThrow(BadRequestError);
      expect(() => sanitizeMessageContent('Bad\x00char')).toThrow(BadRequestError);
    });
  });

  describe('SOS, Ratings & Support Ticket Domain Rules', () => {
    it('enforces valid SOS and support ticket state transitions', () => {
      expect(() => {
        assertValidSosTransition(SosIncidentStatus.OPEN, SosIncidentStatus.ACKNOWLEDGED);
      }).not.toThrow();
      expect(() => {
        assertValidSosTransition(SosIncidentStatus.CLOSED, SosIncidentStatus.OPEN);
      }).toThrow(ConflictError);

      expect(() => {
        assertValidSupportTicketTransition(SupportTicketStatus.OPEN, SupportTicketStatus.RESOLVED);
      }).not.toThrow();
      expect(() => {
        assertValidSupportTicketTransition(SupportTicketStatus.CLOSED, SupportTicketStatus.OPEN);
      }).toThrow(ConflictError);
    });

    it('derives rating direction and blocks self-rating or non-participant rating', () => {
      const p2d = resolveRatingDirectionAndRatee({
        actorUserId: 'p-1',
        passengerUserId: 'p-1',
        driverUserId: 'd-1',
      });
      expect(p2d).toEqual({ direction: 'PASSENGER_TO_DRIVER', rateeUserId: 'd-1' });

      expect(() => {
        resolveRatingDirectionAndRatee({
          actorUserId: 'same-1',
          passengerUserId: 'same-1',
          driverUserId: 'same-1',
        });
      }).toThrow(ConflictError);

      expect(() => {
        resolveRatingDirectionAndRatee({
          actorUserId: 'outsider',
          passengerUserId: 'p-1',
          driverUserId: 'd-1',
        });
      }).toThrow(ForbiddenError);
    });
  });
});
