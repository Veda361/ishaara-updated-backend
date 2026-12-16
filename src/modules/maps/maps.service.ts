import { env } from '../../config/env.js';
import { createMapsProvider, getGoogleMapsServerApiKey } from '../../config/providers.js';
import {
  DevMockLocationServices,
  GooglePlacesAndGeocodingProvider,
  type GeocodeResult,
  type GoogleLocationServices,
  type PlaceAutocompleteSuggestion,
  type PlaceDetailsResult,
} from '../../providers/maps/google-maps-services.js';
import type { MapsProvider, RouteCalculationResult } from '../../providers/maps/maps.provider.js';
import { ServiceUnavailableError } from '../../shared/errors/app-error.js';
import type {
  GeocodeBody,
  PlaceDetailsBody,
  PlacesAutocompleteBody,
  ReverseGeocodeBody,
  RoutePreviewBody,
} from './maps.schema.js';

export function createGoogleLocationServices(): GoogleLocationServices {
  if (env.MAPS_PROVIDER === 'mock-dev') {
    return new DevMockLocationServices(env.NODE_ENV);
  }
  if (env.MAPS_PROVIDER === 'google') {
    const apiKey = getGoogleMapsServerApiKey();
    if (!apiKey) {
      throw new ServiceUnavailableError(
        'Google Maps server API key is missing',
        [],
        'MAPS_UNAVAILABLE',
      );
    }
    return new GooglePlacesAndGeocodingProvider(apiKey, env.MAPS_TIMEOUT_MS);
  }

  return {
    autocompletePlaces() {
      return Promise.reject(
        new ServiceUnavailableError(
          'Location autocomplete is unavailable. Configure MAPS_PROVIDER=google and GOOGLE_MAPS_SERVER_API_KEY.',
          [],
          'MAPS_UNAVAILABLE',
        ),
      );
    },
    getPlaceDetails() {
      return Promise.reject(
        new ServiceUnavailableError(
          'Place details service is unavailable. Configure MAPS_PROVIDER=google and GOOGLE_MAPS_SERVER_API_KEY.',
          [],
          'MAPS_UNAVAILABLE',
        ),
      );
    },
    geocode() {
      return Promise.reject(
        new ServiceUnavailableError(
          'Geocoding service is unavailable. Configure MAPS_PROVIDER=google and GOOGLE_MAPS_SERVER_API_KEY.',
          [],
          'MAPS_UNAVAILABLE',
        ),
      );
    },
    reverseGeocode() {
      return Promise.reject(
        new ServiceUnavailableError(
          'Reverse geocoding service is unavailable. Configure MAPS_PROVIDER=google and GOOGLE_MAPS_SERVER_API_KEY.',
          [],
          'MAPS_UNAVAILABLE',
        ),
      );
    },
  };
}

export class MapsService {
  constructor(
    private readonly getLocationServices: () => GoogleLocationServices = createGoogleLocationServices,
    private readonly getRoutingProvider: () => MapsProvider = createMapsProvider,
  ) {}

  autocompletePlaces(input: PlacesAutocompleteBody): Promise<PlaceAutocompleteSuggestion[]> {
    return this.getLocationServices().autocompletePlaces(input);
  }

  getPlaceDetails(input: PlaceDetailsBody): Promise<PlaceDetailsResult> {
    return this.getLocationServices().getPlaceDetails(input);
  }

  geocode(input: GeocodeBody): Promise<GeocodeResult> {
    return this.getLocationServices().geocode(input);
  }

  reverseGeocode(input: ReverseGeocodeBody): Promise<GeocodeResult> {
    return this.getLocationServices().reverseGeocode(input);
  }

  previewRoute(input: RoutePreviewBody): Promise<RouteCalculationResult> {
    return this.getRoutingProvider().calculateRoute(
      input.origin,
      input.destination,
      input.waypoints ?? [],
    );
  }
}

export const mapsService = new MapsService();
