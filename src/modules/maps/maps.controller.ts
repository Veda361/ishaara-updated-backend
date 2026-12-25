import type { Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { sendSuccess } from '../../shared/utils/response.js';
import type {
  GeocodeBody,
  PlaceDetailsBody,
  PlacesAutocompleteBody,
  ReverseGeocodeBody,
  RoutePreviewBody,
} from './maps.schema.js';
import { mapsService, type MapsService } from './maps.service.js';

export class MapsController {
  constructor(private readonly service: MapsService = mapsService) {}

  autocompletePlaces = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const input = req.body as PlacesAutocompleteBody;
    const suggestions = await this.service.autocompletePlaces(input);
    sendSuccess(res, suggestions, 'Place suggestions retrieved');
  };

  getPlaceDetails = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const input = req.body as PlaceDetailsBody;
    const details = await this.service.getPlaceDetails(input);
    sendSuccess(res, details, 'Place details retrieved');
  };

  geocode = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const input = req.body as GeocodeBody;
    const result = await this.service.geocode(input);
    sendSuccess(res, result, 'Address geocoded');
  };

  reverseGeocode = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const input = req.body as ReverseGeocodeBody;
    const result = await this.service.reverseGeocode(input);
    sendSuccess(res, result, 'Coordinates reverse geocoded');
  };

  previewRoute = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const input = req.body as RoutePreviewBody;
    const route = await this.service.previewRoute(input);
    sendSuccess(res, route, 'Route preview calculated');
  };
}
