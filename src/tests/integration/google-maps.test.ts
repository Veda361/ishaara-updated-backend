import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionResolver } from '../../auth/session.service.js';
import { AccountStatus, GlobalRole } from '../../generated/prisma/enums.js';
import { createRequireAuth } from '../../middleware/authentication.js';
import { errorHandler } from '../../middleware/error-handler.js';
import { createMapsRouter } from '../../modules/maps/maps.routes.js';
import { MapsService } from '../../modules/maps/maps.service.js';
import {
  DevMockLocationServices,
  GooglePlacesAndGeocodingProvider,
} from '../../providers/maps/google-maps-services.js';
import { DevMockMapsProvider, GoogleMapsProvider } from '../../providers/maps/routing-providers.js';
import { buildOpenApiDocument } from '../../shared/contracts/openapi.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';

function makeAuthMiddleware() {
  const resolveSession: SessionResolver = (headers) => {
    if (!headers.authorization) {
      return Promise.resolve(null);
    }
    return Promise.resolve({
      user: {
        id: USER_ID,
        email: 'passenger@ishaara.test',
        emailVerified: true,
        name: 'Asha Passenger',
        phoneNumber: '+919876543210',
        phoneNumberVerified: true,
        globalRole: GlobalRole.PASSENGER,
        accountStatus: AccountStatus.ACTIVE,
        isActive: true,
        isPlatformReviewer: false,
      },
      session: {
        id: '22222222-2222-4222-8222-222222222222',
        userId: USER_ID,
        expiresAt: new Date(Date.now() + 3600_000),
        token: 'test-token',
      },
    });
  };
  return createRequireAuth(resolveSession);
}

describe('Google Maps Platform Backend Integration & Security Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses Google Places API (New) autocomplete and place details payloads cleanly', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            suggestions: [
              {
                placePrediction: {
                  placeId: 'ChIJ_srgi',
                  text: { text: 'SRGI Campus, Jhansi, UP' },
                  structuredFormat: {
                    mainText: { text: 'SRGI Campus' },
                    secondaryText: { text: 'Jhansi, UP' },
                  },
                  types: ['university'],
                },
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'ChIJ_srgi',
            displayName: { text: 'SRGI Campus' },
            formattedAddress: 'Ambabai Road, Jhansi, UP 284003',
            location: { latitude: 25.4924, longitude: 78.5792 },
          }),
          { status: 200 },
        ),
      );

    const provider = new GooglePlacesAndGeocodingProvider('fake-test-key-never-logged', 4000);
    const suggestions = await provider.autocompletePlaces({
      query: 'SRGI',
      locationBias: { latitude: 25.45, longitude: 78.57 },
    });
    expect(suggestions).toEqual([
      {
        placeId: 'ChIJ_srgi',
        primaryText: 'SRGI Campus',
        secondaryText: 'Jhansi, UP',
        fullText: 'SRGI Campus, Jhansi, UP',
        types: ['university'],
        providerName: 'google',
        isMock: false,
      },
    ]);

    const details = await provider.getPlaceDetails({ placeId: 'ChIJ_srgi' });
    expect(details).toEqual({
      placeId: 'ChIJ_srgi',
      displayName: 'SRGI Campus',
      formattedAddress: 'Ambabai Road, Jhansi, UP 284003',
      latitude: 25.4924,
      longitude: 78.5792,
      providerName: 'google',
      isMock: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('parses forward and reverse Geocoding API responses and maps quota/auth/timeout errors safely', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'OK',
            results: [
              {
                place_id: 'ChIJ_elite',
                formatted_address: 'Elite Chauraha, Civil Lines, Jhansi, UP',
                geometry: { location: { lat: 25.4484, lng: 78.5685 } },
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'quota' }), { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }))
      .mockImplementationOnce(() => {
        const err = new DOMException('Aborted', 'AbortError');
        return Promise.reject(err);
      });

    const provider = new GooglePlacesAndGeocodingProvider('fake-test-key-never-logged', 100);
    const geocoded = await provider.geocode({ address: 'Elite Chauraha, Jhansi' });
    expect(geocoded).toMatchObject({
      placeId: 'ChIJ_elite',
      formattedAddress: 'Elite Chauraha, Civil Lines, Jhansi, UP',
      latitude: 25.4484,
      longitude: 78.5685,
    });

    await expect(
      provider.reverseGeocode({ latitude: 25.45, longitude: 78.57 }),
    ).rejects.toMatchObject({
      statusCode: 503,
      code: 'MAPS_QUOTA_EXCEEDED',
    });

    await expect(provider.geocode({ address: 'Jhansi' })).rejects.toMatchObject({
      statusCode: 503,
      code: 'MAPS_AUTH_FAILED',
    });

    await expect(provider.autocompletePlaces({ query: 'Jhansi' })).rejects.toMatchObject({
      statusCode: 503,
      code: 'MAPS_TIMEOUT',
    });
  });

  it('associates queriedCoordinates with reverse-geocode responses without erasing Google rooftop centroid', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: 'OK',
          results: [
            {
              place_id: 'ChIJ_jhansi_pin',
              formatted_address: 'Ekta Colony, Unnao Gate, Jhansi, UP',
              geometry: { location: { lat: 25.4519, lng: 78.5728 } },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const provider = new GooglePlacesAndGeocodingProvider('fake-test-key-never-logged', 4000);
    const res = await provider.reverseGeocode({
      latitude: 25.451234,
      longitude: 78.57189,
    });

    expect(res.formattedAddress).toBe('Ekta Colony, Unnao Gate, Jhansi, UP');
    expect(res.queriedCoordinates).toEqual({
      latitude: 25.451234,
      longitude: 78.57189,
    });
    expect(res.latitude).toBe(25.4519);
    expect(res.longitude).toBe(78.5728);
  });

  it('classifies Routes API 403 authorization and 429 quota failures without leaking keys', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 403 } }), { status: 403 }),
    );
    const routesProvider = new GoogleMapsProvider('fake-test-key-never-logged', 2000);
    await expect(
      routesProvider.calculateRoute(
        { latitude: 25.4924, longitude: 78.5792 },
        { latitude: 25.4484, longitude: 78.5685 },
      ),
    ).rejects.toMatchObject({
      statusCode: 503,
      code: 'MAPS_AUTH_FAILED',
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 429 } }), { status: 429 }),
    );
    await expect(
      routesProvider.calculateRoute(
        { latitude: 25.4924, longitude: 78.5792 },
        { latitude: 25.4484, longitude: 78.5685 },
      ),
    ).rejects.toMatchObject({
      statusCode: 503,
      code: 'MAPS_QUOTA_EXCEEDED',
    });
  });

  it('enforces auth, Zod validation, and routing contracts on /api/v1/maps/*', async () => {
    const mapsService = new MapsService(
      () => new DevMockLocationServices('test'),
      () => new DevMockMapsProvider('test'),
    );

    const app = express();
    app.use(express.json());
    app.use(
      '/api/v1/maps',
      createMapsRouter({ authMiddleware: makeAuthMiddleware(), service: mapsService }),
    );
    app.use(errorHandler);

    const unauth = await request(app)
      .post('/api/v1/maps/places/autocomplete')
      .send({ query: 'SRGI' });
    expect(unauth.status).toBe(401);

    const invalidCoords = await request(app)
      .post('/api/v1/maps/reverse-geocode')
      .set('Authorization', 'Bearer passenger')
      .send({ latitude: 95, longitude: 78.5 });
    expect(invalidCoords.status).toBe(422);

    const autoRes = await request(app)
      .post('/api/v1/maps/places/autocomplete')
      .set('Authorization', 'Bearer passenger')
      .send({ query: 'SRGI' });
    expect(autoRes.status).toBe(200);
    expect(autoRes.body.data.length).toBeGreaterThan(0);

    const detailsRes = await request(app)
      .post('/api/v1/maps/places/details')
      .set('Authorization', 'Bearer passenger')
      .send({ placeId: 'mock-srgi-campus' });
    expect(detailsRes.status).toBe(200);
    expect(detailsRes.body.data.latitude).toBeCloseTo(25.4924);

    const routeRes = await request(app)
      .post('/api/v1/maps/routes/preview')
      .set('Authorization', 'Bearer passenger')
      .send({
        origin: { latitude: 25.4924, longitude: 78.5792 },
        destination: { latitude: 25.4484, longitude: 78.5685 },
      });
    expect(routeRes.status).toBe(200);
    expect(routeRes.body.data.distanceMeters).toBeGreaterThan(1000);
    expect(routeRes.body.data.geometry.type).toBe('LineString');
  });

  it('forbids DevMockLocationServices in production and documents all /maps endpoints in OpenAPI', () => {
    expect(() => new DevMockLocationServices('production')).toThrow(/production/i);

    const doc = buildOpenApiDocument('http://localhost:3001') as unknown as {
      paths: Record<string, Record<string, { summary?: string }>>;
    };
    expect(doc.paths['/maps/places/autocomplete']?.post?.summary).toContain('Places API');
    expect(doc.paths['/maps/places/details']?.post?.summary).toContain('Place ID');
    expect(doc.paths['/maps/geocode']?.post?.summary).toContain('Geocoding API');
    expect(doc.paths['/maps/reverse-geocode']?.post?.summary).toContain('Geocoding API');
    expect(doc.paths['/maps/routes/preview']?.post?.summary).toContain('route geometry');
  });
});
