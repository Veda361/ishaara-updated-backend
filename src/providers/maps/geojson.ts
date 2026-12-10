import { z } from 'zod';
import { BadRequestError } from '../../shared/errors/app-error.js';
import type { Coordinates } from '../../shared/validators/common.schemas.js';

export interface GeoJsonLineString {
  type: 'LineString';
  coordinates: Array<[number, number]>;
}

const lonLatTupleSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

export const geoJsonLineStringSchema = z.object({
  type: z.literal('LineString'),
  coordinates: z.array(lonLatTupleSchema).min(2, 'LineString must contain at least 2 coordinates'),
});

export function validateGeoJsonLineString(input: unknown): GeoJsonLineString {
  const parsed = geoJsonLineStringSchema.safeParse(input);
  if (!parsed.success) {
    throw new BadRequestError(
      'Invalid GeoJSON LineString geometry',
      parsed.error.issues.map((issue) => ({
        field: issue.path.map(String).join('.'),
        message: issue.message,
        code: issue.code,
      })),
      'INVALID_GEOJSON',
    );
  }
  return parsed.data;
}

/**
 * Decodes a standard Google Encoded Polyline (precision 1e5) into GeoJSON [lng, lat] pairs.
 */
export function decodeEncodedPolyline(encoded: string): GeoJsonLineString {
  const coords: Array<[number, number]> = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const deltaLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += deltaLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const deltaLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += deltaLng;

    coords.push([Number((lng / 1e5).toFixed(6)), Number((lat / 1e5).toFixed(6))]);
  }

  return validateGeoJsonLineString({ type: 'LineString', coordinates: coords });
}

export function haversineDistanceMeters(a: Coordinates, b: Coordinates): number {
  const earthRadiusMeters = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * sinLng * sinLng;
  return 2 * earthRadiusMeters * Math.asin(Math.min(1, Math.sqrt(h)));
}
