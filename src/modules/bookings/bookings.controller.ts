import type { Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendCreated, sendPaginated, sendSuccess } from '../../shared/utils/response.js';
import type {
  CancelBookingBody,
  CreateBookingBody,
  ListBookingsQuery,
  RejectBookingBody,
} from './bookings.schema.js';
import { bookingsService } from './bookings.service.js';

function requireUserId(req: Request): string {
  if (!req.auth) {
    throw new UnauthorizedError('Authentication required');
  }
  return req.auth.user.id;
}

function getRequestMetadata(req: Request): {
  ipAddress?: string | null;
  requestId?: string | null;
} {
  return {
    ipAddress: req.ip ?? null,
    requestId: req.requestId,
  };
}

export const bookingsController = {
  create: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const body = req.body as CreateBookingBody;
    const { booking, idempotentReplay } = await bookingsService.createBooking(
      { userId, metadata: getRequestMetadata(req) },
      body,
    );

    if (idempotentReplay) {
      sendSuccess(res, booking, 'Existing idempotent booking returned');
      return;
    }

    sendCreated(res, booking, 'Booking request created with held seats');
  },

  listMine: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const validated = res.locals['validated'] as { query?: ListBookingsQuery } | undefined;
    const query = validated?.query ?? { page: 1, limit: 20 };
    const { items, total } = await bookingsService.listPassengerBookings(userId, query);
    sendPaginated(
      res,
      items,
      {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
      'Passenger bookings retrieved',
    );
  },

  listDriverRequests: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const validated = res.locals['validated'] as { query?: ListBookingsQuery } | undefined;
    const query = validated?.query ?? { page: 1, limit: 20 };
    const { items, total } = await bookingsService.listDriverBookingRequests(userId, query);
    sendPaginated(
      res,
      items,
      {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
      'Driver booking requests retrieved',
    );
  },

  listAgencyBookings: async (req: Request, res: Response): Promise<void> => {
    requireUserId(req);
    const agencyId = getRequiredParam(req, 'agencyId');
    const validated = res.locals['validated'] as { query?: ListBookingsQuery } | undefined;
    const query = validated?.query ?? { page: 1, limit: 20 };
    const { items, total } = await bookingsService.listAgencyBookings(agencyId, query);
    sendPaginated(
      res,
      items,
      {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
      'Agency bookings retrieved',
    );
  },

  getById: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const bookingId = getRequiredParam(req, 'bookingId');
    const booking = await bookingsService.getBookingDetail(userId, bookingId);
    sendSuccess(res, booking, 'Booking retrieved');
  },

  accept: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const bookingId = getRequiredParam(req, 'bookingId');
    const booking = await bookingsService.acceptBooking(
      { userId, metadata: getRequestMetadata(req) },
      bookingId,
    );
    sendSuccess(res, booking, 'Booking accepted');
  },

  reject: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const bookingId = getRequiredParam(req, 'bookingId');
    const body = req.body as RejectBookingBody;
    const booking = await bookingsService.rejectBooking(
      { userId, metadata: getRequestMetadata(req) },
      bookingId,
      body,
    );
    sendSuccess(res, booking, 'Booking rejected and seats released');
  },

  cancel: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const bookingId = getRequiredParam(req, 'bookingId');
    const body = req.body as CancelBookingBody;
    const booking = await bookingsService.cancelBooking(
      { userId, metadata: getRequestMetadata(req) },
      bookingId,
      body,
    );
    sendSuccess(res, booking, 'Booking cancelled and seats released');
  },

  complete: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const bookingId = getRequiredParam(req, 'bookingId');
    const booking = await bookingsService.completeBooking(
      { userId, metadata: getRequestMetadata(req) },
      bookingId,
    );
    sendSuccess(res, booking, 'Booking completed');
  },
};
