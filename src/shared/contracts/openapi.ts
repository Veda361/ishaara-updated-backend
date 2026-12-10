import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
  extendZodWithOpenApi,
} from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import {
  createAgencySchema,
  submitAgencyDocumentSchema,
  updateAgencySchema,
} from '../../modules/agencies/agencies.schema.js';
import {
  reviewAgencyDriverSchema,
  revokeMembershipSchema,
  updateAgencyMembershipSchema,
} from '../../modules/agency-members/agency-members.schema.js';
import { createInvitationSchema } from '../../modules/driver-invitations/driver-invitations.schema.js';
import {
  cancelBookingSchema,
  createBookingSchema,
  rejectBookingSchema,
} from '../../modules/bookings/bookings.schema.js';
import {
  createPaymentOrderSchema,
  requestRefundSchema,
  verifyPaymentSchema,
} from '../../modules/payments/payments.schema.js';
import { prepareAgencySettlementSchema } from '../../modules/settlements/settlements.schema.js';
import {
  onboardDriverSchema,
  submitDriverDocumentSchema,
  updateDriverProfileSchema,
} from '../../modules/drivers/drivers.schema.js';
import { searchJourneysSchema } from '../../modules/journey-discovery/journey-discovery.schema.js';
import {
  cancelJourneySchema,
  createJourneySchema,
  updateJourneySchema,
} from '../../modules/journey-offers/journey-offers.schema.js';
import { upsertPassengerProfileSchema } from '../../modules/passengers/passengers.schema.js';
import {
  accountLifecycleReasonSchema,
  updateMyProfileSchema,
} from '../../modules/users/users.schema.js';
import {
  assignVehicleDriverSchema,
  registerVehicleSchema,
  submitVehicleDocumentSchema,
  unassignVehicleDriverSchema,
  updateVehicleSchema,
} from '../../modules/vehicles/vehicles.schema.js';
import {
  confirmUploadSchema,
  presignUploadSchema,
  verificationDecisionSchema,
  verificationReasonRequiredSchema,
} from '../../modules/verification/verification.schema.js';

extendZodWithOpenApi(z);

export const openApiRegistry = new OpenAPIRegistry();

openApiRegistry.registerComponent('securitySchemes', 'sessionCookie', {
  type: 'apiKey',
  in: 'cookie',
  name: 'ishaara.session_token',
});

const healthDataSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  service: z.string(),
  version: z.string(),
  uptimeSeconds: z.number(),
  timestamp: z.string(),
});

const dependencyCheckSchema = z.object({
  status: z.enum(['up', 'down']),
  latencyMs: z.number().optional(),
  message: z.string().optional(),
});

const readinessDataSchema = z.object({
  status: z.enum(['ready', 'not_ready']),
  checks: z.object({
    postgres: dependencyCheckSchema,
    redis: dependencyCheckSchema,
  }),
  timestamp: z.string(),
});

const apiSuccessEnvelope = <T extends z.ZodType>(dataSchema: T) =>
  z.object({
    success: z.literal(true),
    message: z.string(),
    data: dataSchema,
    meta: z.record(z.string(), z.unknown()),
  });

const genericSuccessSchema = apiSuccessEnvelope(z.unknown());
const defaultResponses = {
  200: {
    description: 'Success',
    content: { 'application/json': { schema: genericSuccessSchema } },
  },
  401: { description: 'Unauthorized' },
  403: { description: 'Forbidden' },
  422: { description: 'Validation error' },
};

// System endpoints
openApiRegistry.registerPath({
  method: 'get',
  path: '/health',
  tags: ['System'],
  summary: 'Liveness probe',
  responses: {
    200: {
      description: 'Application process is alive',
      content: { 'application/json': { schema: apiSuccessEnvelope(healthDataSchema) } },
    },
  },
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/health/ready',
  tags: ['System'],
  summary: 'Readiness probe',
  responses: {
    200: {
      description: 'All critical dependencies are reachable',
      content: { 'application/json': { schema: apiSuccessEnvelope(readinessDataSchema) } },
    },
    503: { description: 'One or more critical dependencies are unreachable' },
  },
});

// Identity & Users
const authSecurity = [{ sessionCookie: [] }];

openApiRegistry.registerPath({
  method: 'get',
  path: '/users/me',
  tags: ['Users'],
  summary: 'Get authenticated user profile',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'patch',
  path: '/users/me',
  tags: ['Users'],
  summary: 'Update self-service user profile fields',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: updateMyProfileSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/users/me/account-status',
  tags: ['Users'],
  summary: 'Get account lifecycle status',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/users/me/deactivate',
  tags: ['Users'],
  summary: 'Deactivate account and revoke all active sessions',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: accountLifecycleReasonSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/users/me/request-deletion',
  tags: ['Users'],
  summary: 'Request account deletion and revoke active sessions',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: accountLifecycleReasonSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/users/me/sessions',
  tags: ['Users'],
  summary: 'List active sessions for current user',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/users/me/sessions/{sessionId}/revoke',
  tags: ['Users'],
  summary: 'Revoke a specific owned session',
  security: authSecurity,
  responses: defaultResponses,
});

// Passengers
openApiRegistry.registerPath({
  method: 'get',
  path: '/passengers/me',
  tags: ['Passengers'],
  summary: 'Get passenger profile',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'put',
  path: '/passengers/me',
  tags: ['Passengers'],
  summary: 'Create or update passenger profile',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: upsertPassengerProfileSchema } } } },
  responses: defaultResponses,
});

// Drivers
openApiRegistry.registerPath({
  method: 'post',
  path: '/drivers/onboard',
  tags: ['Drivers'],
  summary: 'Start or update driver onboarding',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: onboardDriverSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/drivers/me',
  tags: ['Drivers'],
  summary: 'Get driver profile',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'patch',
  path: '/drivers/me',
  tags: ['Drivers'],
  summary: 'Update driver profile and availability (requires approval for availability)',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: updateDriverProfileSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/drivers/me/verification',
  tags: ['Drivers'],
  summary: 'Get driver verification status and submitted documents',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/drivers/me/documents',
  tags: ['Drivers'],
  summary: 'Submit driver KYC document',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: submitDriverDocumentSchema } } } },
  responses: defaultResponses,
});

// Agencies & Memberships
openApiRegistry.registerPath({
  method: 'post',
  path: '/agencies',
  tags: ['Agencies'],
  summary: 'Register a new transport agency',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: createAgencySchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/agencies/{agencyId}',
  tags: ['Agencies'],
  summary: 'Get agency details (tenant-isolated)',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'patch',
  path: '/agencies/{agencyId}',
  tags: ['Agencies'],
  summary: 'Update agency details (owner only)',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: updateAgencySchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/agencies/{agencyId}/verification',
  tags: ['Agencies'],
  summary: 'Get agency verification status',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/agencies/{agencyId}/verification/documents',
  tags: ['Agencies'],
  summary: 'Submit agency verification document',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: submitAgencyDocumentSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/agencies/{agencyId}/members',
  tags: ['Agency Members'],
  summary: 'List agency members',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'patch',
  path: '/agencies/{agencyId}/members/{membershipId}',
  tags: ['Agency Members'],
  summary: 'Update agency membership role or status',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: updateAgencyMembershipSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'delete',
  path: '/agencies/{agencyId}/members/{membershipId}',
  tags: ['Agency Members'],
  summary: 'Revoke agency membership',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: revokeMembershipSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'patch',
  path: '/agencies/{agencyId}/drivers/{driverProfileId}/approval',
  tags: ['Agency Members'],
  summary: 'Approve, reject, or suspend an agency driver',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: reviewAgencyDriverSchema } } } },
  responses: defaultResponses,
});

// Driver Invitations
openApiRegistry.registerPath({
  method: 'post',
  path: '/agencies/{agencyId}/invitations',
  tags: ['Driver Invitations'],
  summary: 'Create agency driver invitation',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: createInvitationSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/agencies/{agencyId}/invitations',
  tags: ['Driver Invitations'],
  summary: 'List agency invitations',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/agencies/{agencyId}/invitations/{invitationId}/resend',
  tags: ['Driver Invitations'],
  summary: 'Resend invitation with rotated token',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/agencies/{agencyId}/invitations/{invitationId}/revoke',
  tags: ['Driver Invitations'],
  summary: 'Revoke pending invitation',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/invitations/{token}',
  tags: ['Driver Invitations'],
  summary: 'Validate invitation token status',
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/invitations/{token}/accept',
  tags: ['Driver Invitations'],
  summary: 'Accept invitation (idempotent, single-use)',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/invitations/{token}/reject',
  tags: ['Driver Invitations'],
  summary: 'Reject pending invitation',
  security: authSecurity,
  responses: defaultResponses,
});

// Documents & Storage
openApiRegistry.registerPath({
  method: 'post',
  path: '/documents/presign-upload',
  tags: ['Documents'],
  summary: 'Request server-controlled presigned upload URL',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: presignUploadSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/documents/{storageObjectId}/confirm',
  tags: ['Documents'],
  summary: 'Confirm private object upload completion',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: confirmUploadSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/documents/{storageObjectId}/download-url',
  tags: ['Documents'],
  summary: 'Generate short-lived authorized download URL',
  security: authSecurity,
  responses: defaultResponses,
});

// Verification Reviews
openApiRegistry.registerPath({
  method: 'get',
  path: '/verification/cases/{caseId}',
  tags: ['Verification'],
  summary: 'Get verification case details and history',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/verification/cases/{caseId}/start-review',
  tags: ['Verification'],
  summary: 'Move case to UNDER_REVIEW (platform reviewer only)',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: verificationDecisionSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/verification/cases/{caseId}/approve',
  tags: ['Verification'],
  summary: 'Approve verification case (platform reviewer only)',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: verificationDecisionSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/verification/cases/{caseId}/reject',
  tags: ['Verification'],
  summary: 'Reject verification case with reason (platform reviewer only)',
  security: authSecurity,
  request: {
    body: { content: { 'application/json': { schema: verificationReasonRequiredSchema } } },
  },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/verification/cases/{caseId}/request-resubmission',
  tags: ['Verification'],
  summary: 'Request document resubmission (platform reviewer only)',
  security: authSecurity,
  request: {
    body: { content: { 'application/json': { schema: verificationReasonRequiredSchema } } },
  },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/verification/cases/{caseId}/suspend',
  tags: ['Verification'],
  summary: 'Suspend verified entity (platform reviewer only)',
  security: authSecurity,
  request: {
    body: { content: { 'application/json': { schema: verificationReasonRequiredSchema } } },
  },
  responses: defaultResponses,
});

// Vehicles
openApiRegistry.registerPath({
  method: 'post',
  path: '/vehicles',
  tags: ['Vehicles'],
  summary: 'Register individual or agency vehicle',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: registerVehicleSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/vehicles/{vehicleId}',
  tags: ['Vehicles'],
  summary: 'Get authorized vehicle details',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'patch',
  path: '/vehicles/{vehicleId}',
  tags: ['Vehicles'],
  summary: 'Update vehicle information',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: updateVehicleSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/vehicles/{vehicleId}/assign-driver',
  tags: ['Vehicles'],
  summary: 'Assign driver to approved vehicle (preserves history)',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: assignVehicleDriverSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/vehicles/{vehicleId}/unassign-driver',
  tags: ['Vehicles'],
  summary: 'Unassign active driver from vehicle',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: unassignVehicleDriverSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/vehicles/{vehicleId}/documents',
  tags: ['Vehicles'],
  summary: 'Submit vehicle verification document',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: submitVehicleDocumentSchema } } } },
  responses: defaultResponses,
});

// Journey Offers & Discovery
openApiRegistry.registerPath({
  method: 'post',
  path: '/journeys',
  tags: ['Journeys'],
  summary: 'Create a journey draft (individual or agency driver)',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: createJourneySchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/journeys/{journeyId}/publish',
  tags: ['Journeys'],
  summary: 'Publish a journey draft after eligibility and route validation',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/journeys/me',
  tags: ['Journeys'],
  summary: 'List authenticated driver journeys',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/journeys/{journeyId}',
  tags: ['Journeys'],
  summary: 'Get driver-owned journey details',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'patch',
  path: '/journeys/{journeyId}',
  tags: ['Journeys'],
  summary: 'Update permitted journey details',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: updateJourneySchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/journeys/{journeyId}/cancel',
  tags: ['Journeys'],
  summary: 'Cancel a journey and invalidate search cache',
  security: authSecurity,
  request: {
    body: {
      content: {
        'application/json': {
          schema: cancelJourneySchema.unwrap(),
        },
      },
    },
  },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/journeys/search',
  tags: ['Journey Discovery'],
  summary: 'Unified PostGIS + road-route search across individual and agency journeys',
  request: { body: { content: { 'application/json': { schema: searchJourneysSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/journeys/{journeyId}/route',
  tags: ['Journey Discovery'],
  summary: 'Get sanitized route geometry and capacity for a published journey',
  responses: defaultResponses,
});

// Phase 4 — Bookings, Payments & Financial Ledger
openApiRegistry.registerPath({
  method: 'post',
  path: '/bookings',
  tags: ['Bookings'],
  summary: 'Request a booking with atomic PostgreSQL seat reservation hold',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: createBookingSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/bookings/me',
  tags: ['Bookings'],
  summary: 'List passenger booking history',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/bookings/driver/requests',
  tags: ['Bookings'],
  summary: 'List booking requests for the authenticated driver journeys',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/bookings/agencies/{agencyId}',
  tags: ['Bookings'],
  summary: 'List agency-scoped bookings for agency owners and managers',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/bookings/{bookingId}',
  tags: ['Bookings'],
  summary: 'Get booking details with seat reservation and status history',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/bookings/{bookingId}/accept',
  tags: ['Bookings'],
  summary: 'Accept a PENDING booking request (driver or authorized agency admin)',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/bookings/{bookingId}/reject',
  tags: ['Bookings'],
  summary: 'Reject a PENDING booking request and release held seats',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: rejectBookingSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/bookings/{bookingId}/cancel',
  tags: ['Bookings'],
  summary: 'Cancel booking, release seats, evaluate refund policy, and queue refund',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: cancelBookingSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/bookings/{bookingId}/complete',
  tags: ['Bookings'],
  summary: 'Mark a confirmed booking as completed',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/payments/orders',
  tags: ['Payments'],
  summary: 'Create a payment order for an ACCEPTED booking',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: createPaymentOrderSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/payments/verify',
  tags: ['Payments'],
  summary:
    'Verify payment signature server-side, confirm booking, and record balanced ledger entries',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: verifyPaymentSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/payments/webhooks/{provider}',
  tags: ['Payments'],
  summary: 'Ingest HMAC-signed payment gateway webhook idempotently',
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/payments/refunds',
  tags: ['Payments'],
  summary: 'Request policy-computed refund for a cancelled paid booking',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: requestRefundSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/payments/{paymentId}',
  tags: ['Payments'],
  summary: 'Retrieve authorized payment and refund details',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/settlements/me',
  tags: ['Settlements'],
  summary: 'Retrieve driver ledger account balance and settlement history',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/settlements/agencies/{agencyId}',
  tags: ['Settlements'],
  summary: 'Retrieve agency ledger balance and settlement history',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/settlements/agencies/{agencyId}/prepare',
  tags: ['Settlements'],
  summary: 'Prepare an agency settlement record inside the agency ledger account',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: prepareAgencySettlementSchema } } } },
  responses: defaultResponses,
});

export function buildOpenApiDocument(serverUrl: string) {
  const generator = new OpenApiGeneratorV31(openApiRegistry.definitions);
  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'ISHAARA Backend API',
      version: '0.4.0',
      description:
        'Centralized Modular Monolith API for ISHAARA Passenger App, Driver App, and Agency Owner Dashboard.',
    },
    servers: [
      {
        url: serverUrl,
        description: 'Configured application server',
      },
    ],
  });
}
