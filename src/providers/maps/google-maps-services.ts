import { z } from 'zod';
import { logger } from '../../config/logger.js';
import {
  BadRequestError,
  NotFoundError,
  ServiceUnavailableError,
} from '../../shared/errors/app-error.js';
import type { Coordinates } from '../../shared/validators/common.schemas.js';

export interface PlaceAutocompleteSuggestion {
  placeId: string;
  primaryText: string;
  secondaryText: string;
  fullText: string;
  types?: string[];
  providerName: string;
  isMock: boolean;
}

export interface PlaceDetailsResult {
  placeId: string;
  displayName: string;
  formattedAddress: string;
  latitude: number;
  longitude: number;
  providerName: string;
  isMock: boolean;
}

export interface GeocodeResult {
  placeId: string | null;
  formattedAddress: string;
  latitude: number;
  longitude: number;
  queriedCoordinates?: Coordinates;
  providerName: string;
  isMock: boolean;
}

export interface GoogleLocationServices {
  autocompletePlaces(params: {
    query: string;
    sessionToken?: string;
    locationBias?: Coordinates;
    radiusMeters?: number;
    regionCode?: string;
  }): Promise<PlaceAutocompleteSuggestion[]>;
  getPlaceDetails(params: { placeId: string; sessionToken?: string }): Promise<PlaceDetailsResult>;
  geocode(params: { address: string; regionCode?: string }): Promise<GeocodeResult>;
  reverseGeocode(coordinates: Coordinates): Promise<GeocodeResult>;
}

const googlePlacesAutocompleteResponseSchema = z.object({
  suggestions: z
    .array(
      z.object({
        placePrediction: z
          .object({
            placeId: z.string().min(1),
            text: z.object({ text: z.string() }).optional(),
            structuredFormat: z
              .object({
                mainText: z.object({ text: z.string() }).optional(),
                secondaryText: z.object({ text: z.string() }).optional(),
              })
              .optional(),
            types: z.array(z.string()).optional(),
          })
          .optional(),
      }),
    )
    .optional(),
});

const googlePlaceDetailsResponseSchema = z.object({
  id: z.string().min(1),
  displayName: z.object({ text: z.string() }).optional(),
  formattedAddress: z.string().optional(),
  location: z.object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
  }),
});

const googleGeocodeResponseSchema = z.object({
  status: z.string(),
  error_message: z.string().optional(),
  results: z.array(
    z.object({
      place_id: z.string().optional(),
      formatted_address: z.string(),
      geometry: z.object({
        location: z.object({
          lat: z.number().min(-90).max(90),
          lng: z.number().min(-180).max(180),
        }),
      }),
    }),
  ),
});

async function executeGoogleHttpRequest(params: {
  operation: string;
  url: string;
  init: RequestInit;
  timeoutMs: number;
}): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, params.timeoutMs);
  const startedAt = Date.now();

  try {
    const response = await fetch(params.url, { ...params.init, signal: controller.signal });
    clearTimeout(timer);

    logger.info(
      {
        operation: params.operation,
        provider: 'google',
        statusCode: response.status,
        latencyMs: Date.now() - startedAt,
      },
      'Google Maps upstream request completed',
    );

    if (response.status === 401 || response.status === 403) {
      throw new ServiceUnavailableError(
        'Google Maps API key rejected or lacks required API permission',
        [],
        'MAPS_AUTH_FAILED',
      );
    }

    if (response.status === 429) {
      throw new ServiceUnavailableError(
        'Google Maps API quota exceeded',
        [],
        'MAPS_QUOTA_EXCEEDED',
      );
    }

    if (response.status >= 500) {
      throw new ServiceUnavailableError(
        'Google Maps upstream service temporarily unavailable',
        [],
        'MAPS_UNAVAILABLE',
      );
    }

    if (!response.ok) {
      throw new BadRequestError(
        `Google Maps rejected ${params.operation} request (HTTP ${response.status})`,
        [],
        'MAPS_INVALID_REQUEST',
      );
    }

    return await response.json();
  } catch (error) {
    clearTimeout(timer);
    if (error instanceof ServiceUnavailableError || error instanceof BadRequestError) {
      throw error;
    }

    const errorName = error instanceof Error ? error.name : 'UnknownError';
    logger.error(
      {
        operation: params.operation,
        provider: 'google',
        errorName,
        latencyMs: Date.now() - startedAt,
      },
      'Google Maps upstream request failed',
    );

    if (errorName === 'AbortError') {
      throw new ServiceUnavailableError('Google Maps request timed out', [], 'MAPS_TIMEOUT');
    }

    throw new ServiceUnavailableError(
      'Unable to reach Google Maps upstream service',
      [],
      'MAPS_UNAVAILABLE',
    );
  }
}

export class GooglePlacesAndGeocodingProvider implements GoogleLocationServices {
  constructor(
    private readonly apiKey: string,
    private readonly timeoutMs: number,
  ) {}

  async autocompletePlaces(params: {
    query: string;
    sessionToken?: string;
    locationBias?: Coordinates;
    radiusMeters?: number;
    regionCode?: string;
  }): Promise<PlaceAutocompleteSuggestion[]> {
    const requestBody: Record<string, unknown> = {
      input: params.query,
      includedRegionCodes: [params.regionCode ?? 'IN'],
    };

    if (params.sessionToken) {
      requestBody['sessionToken'] = params.sessionToken;
    }

    if (params.locationBias) {
      requestBody['locationBias'] = {
        circle: {
          center: {
            latitude: params.locationBias.latitude,
            longitude: params.locationBias.longitude,
          },
          radius: params.radiusMeters ?? 25_000,
        },
      };
    }

    const raw = await executeGoogleHttpRequest({
      operation: 'places.autocomplete',
      url: 'https://places.googleapis.com/v1/places:autocomplete',
      init: {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': this.apiKey,
          'X-Goog-FieldMask':
            'suggestions.placePrediction.placeId,suggestions.placePrediction.text,suggestions.placePrediction.structuredFormat,suggestions.placePrediction.types',
        },
        body: JSON.stringify(requestBody),
      },
      timeoutMs: this.timeoutMs,
    });

    const parsed = googlePlacesAutocompleteResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ServiceUnavailableError(
        'Invalid response payload from Google Places Autocomplete API',
        [],
        'MAPS_UPSTREAM_ERROR',
      );
    }

    const suggestions: PlaceAutocompleteSuggestion[] = [];
    for (const item of parsed.data.suggestions ?? []) {
      const pred = item.placePrediction;
      if (!pred) {
        continue;
      }
      const primaryText = pred.structuredFormat?.mainText?.text ?? pred.text?.text ?? pred.placeId;
      const secondaryText = pred.structuredFormat?.secondaryText?.text ?? '';
      const fullText =
        pred.text?.text ?? (secondaryText ? `${primaryText}, ${secondaryText}` : primaryText);

      suggestions.push({
        placeId: pred.placeId,
        primaryText,
        secondaryText,
        fullText,
        ...(pred.types ? { types: pred.types } : {}),
        providerName: 'google',
        isMock: false,
      });
    }

    return suggestions;
  }

  async getPlaceDetails(params: {
    placeId: string;
    sessionToken?: string;
  }): Promise<PlaceDetailsResult> {
    const query = new URLSearchParams();
    if (params.sessionToken) {
      query.set('sessionToken', params.sessionToken);
    }
    const qs = query.toString();
    const url = `https://places.googleapis.com/v1/places/${encodeURIComponent(params.placeId)}${qs ? `?${qs}` : ''}`;

    const raw = await executeGoogleHttpRequest({
      operation: 'places.details',
      url,
      init: {
        method: 'GET',
        headers: {
          'X-Goog-Api-Key': this.apiKey,
          'X-Goog-FieldMask': 'id,displayName,formattedAddress,location',
        },
      },
      timeoutMs: this.timeoutMs,
    });

    const parsed = googlePlaceDetailsResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ServiceUnavailableError(
        'Invalid response payload from Google Place Details API',
        [],
        'MAPS_UPSTREAM_ERROR',
      );
    }

    const address = parsed.data.formattedAddress ?? '';
    return {
      placeId: parsed.data.id,
      displayName: parsed.data.displayName?.text ?? (address || parsed.data.id),
      formattedAddress: address || parsed.data.displayName?.text || parsed.data.id,
      latitude: parsed.data.location.latitude,
      longitude: parsed.data.location.longitude,
      providerName: 'google',
      isMock: false,
    };
  }

  private mapGeocodeResponse(raw: unknown, notFoundMessage: string): GeocodeResult {
    const parsed = googleGeocodeResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ServiceUnavailableError(
        'Invalid response payload from Google Geocoding API',
        [],
        'MAPS_UPSTREAM_ERROR',
      );
    }

    const status = parsed.data.status;
    if (status === 'OVER_DAILY_LIMIT' || status === 'OVER_QUERY_LIMIT') {
      throw new ServiceUnavailableError(
        'Google Geocoding API quota exceeded',
        [],
        'MAPS_QUOTA_EXCEEDED',
      );
    }
    if (status === 'REQUEST_DENIED') {
      throw new ServiceUnavailableError(
        'Google Geocoding API key rejected or unauthorized',
        [],
        'MAPS_AUTH_FAILED',
      );
    }
    if (status === 'INVALID_REQUEST') {
      throw new BadRequestError('Invalid geocoding parameters', [], 'MAPS_INVALID_REQUEST');
    }
    if (status === 'ZERO_RESULTS' || parsed.data.results.length === 0) {
      throw new NotFoundError(notFoundMessage, 'GEOCODE_NOT_FOUND');
    }
    if (status !== 'OK') {
      throw new ServiceUnavailableError(
        `Google Geocoding API error (${status})`,
        [],
        'MAPS_UPSTREAM_ERROR',
      );
    }

    const first = parsed.data.results[0];
    if (!first) {
      throw new NotFoundError(notFoundMessage, 'GEOCODE_NOT_FOUND');
    }

    return {
      placeId: first.place_id ?? null,
      formattedAddress: first.formatted_address,
      latitude: first.geometry.location.lat,
      longitude: first.geometry.location.lng,
      providerName: 'google',
      isMock: false,
    };
  }

  async geocode(params: { address: string; regionCode?: string }): Promise<GeocodeResult> {
    const qs = new URLSearchParams({
      address: params.address,
      region: (params.regionCode ?? 'in').toLowerCase(),
      key: this.apiKey,
    });

    const raw = await executeGoogleHttpRequest({
      operation: 'geocoding.forward',
      url: `https://maps.googleapis.com/maps/api/geocode/json?${qs.toString()}`,
      init: { method: 'GET' },
      timeoutMs: this.timeoutMs,
    });

    return this.mapGeocodeResponse(raw, 'No matching location found for address');
  }

  async reverseGeocode(coordinates: Coordinates): Promise<GeocodeResult> {
    const qs = new URLSearchParams({
      latlng: `${coordinates.latitude},${coordinates.longitude}`,
      key: this.apiKey,
    });

    const raw = await executeGoogleHttpRequest({
      operation: 'geocoding.reverse',
      url: `https://maps.googleapis.com/maps/api/geocode/json?${qs.toString()}`,
      init: { method: 'GET' },
      timeoutMs: this.timeoutMs,
    });

    const mapped = this.mapGeocodeResponse(raw, 'No street address found for coordinates');
    return {
      ...mapped,
      queriedCoordinates: {
        latitude: coordinates.latitude,
        longitude: coordinates.longitude,
      },
    };
  }
}

const DEV_MOCK_PLACES: ReadonlyArray<{
  placeId: string;
  primaryText: string;
  secondaryText: string;
  latitude: number;
  longitude: number;
}> = [
  {
    placeId: 'mock-srgi-campus',
    primaryText: 'SRGI Campus',
    secondaryText: 'Ambabai Road, Jhansi, Uttar Pradesh',
    latitude: 25.4924,
    longitude: 78.5792,
  },
  {
    placeId: 'mock-srgi-gate-1',
    primaryText: 'SRGI Gate 1',
    secondaryText: 'SRGI Campus, Jhansi, Uttar Pradesh',
    latitude: 25.4908,
    longitude: 78.5776,
  },
  {
    placeId: 'mock-elite-chauraha',
    primaryText: 'Elite Chauraha',
    secondaryText: 'Civil Lines, Jhansi, Uttar Pradesh',
    latitude: 25.4484,
    longitude: 78.5685,
  },
  {
    placeId: 'mock-civil-lines',
    primaryText: 'Civil Lines',
    secondaryText: 'Civil Lines, Jhansi, Uttar Pradesh',
    latitude: 25.4534,
    longitude: 78.5675,
  },
  {
    placeId: 'mock-medical-college',
    primaryText: 'MLB Medical College',
    secondaryText: 'Kanpur Road, Jhansi, Uttar Pradesh',
    latitude: 25.4547,
    longitude: 78.5988,
  },
];

export class DevMockLocationServices implements GoogleLocationServices {
  constructor(environment: string) {
    if (environment === 'production') {
      throw new Error('DevMockLocationServices is strictly forbidden in production');
    }
  }

  autocompletePlaces(params: {
    query: string;
    sessionToken?: string;
    locationBias?: Coordinates;
    radiusMeters?: number;
    regionCode?: string;
  }): Promise<PlaceAutocompleteSuggestion[]> {
    const q = params.query.trim().toLowerCase();
    const matches = DEV_MOCK_PLACES.filter(
      (item) =>
        item.primaryText.toLowerCase().includes(q) || item.secondaryText.toLowerCase().includes(q),
    );
    return Promise.resolve(
      matches.map((item) => ({
        placeId: item.placeId,
        primaryText: item.primaryText,
        secondaryText: item.secondaryText,
        fullText: `${item.primaryText}, ${item.secondaryText}`,
        types: ['point_of_interest'],
        providerName: 'mock-dev',
        isMock: true,
      })),
    );
  }

  getPlaceDetails(params: { placeId: string }): Promise<PlaceDetailsResult> {
    const match = DEV_MOCK_PLACES.find((item) => item.placeId === params.placeId);
    if (!match) {
      return Promise.reject(new NotFoundError('Place not found', 'PLACE_NOT_FOUND'));
    }
    return Promise.resolve({
      placeId: match.placeId,
      displayName: match.primaryText,
      formattedAddress: `${match.primaryText}, ${match.secondaryText}`,
      latitude: match.latitude,
      longitude: match.longitude,
      providerName: 'mock-dev',
      isMock: true,
    });
  }

  geocode(params: { address: string }): Promise<GeocodeResult> {
    const q = params.address.trim().toLowerCase();
    const match = DEV_MOCK_PLACES.find(
      (item) =>
        item.primaryText.toLowerCase().includes(q) ||
        `${item.primaryText}, ${item.secondaryText}`.toLowerCase().includes(q),
    );
    if (!match) {
      return Promise.reject(new NotFoundError('No matching location found', 'GEOCODE_NOT_FOUND'));
    }
    return Promise.resolve({
      placeId: match.placeId,
      formattedAddress: `${match.primaryText}, ${match.secondaryText}`,
      latitude: match.latitude,
      longitude: match.longitude,
      providerName: 'mock-dev',
      isMock: true,
    });
  }

  reverseGeocode(coordinates: Coordinates): Promise<GeocodeResult> {
    return Promise.resolve({
      placeId: 'mock-reverse-point',
      formattedAddress: `Approx. ${coordinates.latitude.toFixed(4)}, ${coordinates.longitude.toFixed(4)} (mock-dev)`,
      latitude: coordinates.latitude,
      longitude: coordinates.longitude,
      queriedCoordinates: {
        latitude: coordinates.latitude,
        longitude: coordinates.longitude,
      },
      providerName: 'mock-dev',
      isMock: true,
    });
  }
}
