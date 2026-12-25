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
  geocodeSchema,
  placeDetailsSchema,
  placesAutocompleteSchema,
  reverseGeocodeSchema,
  routePreviewSchema,
} from '../../modules/maps/maps.schema.js';
import {
  createConversationSchema,
  reportConversationSchema,
  sendMessageSchema,
} from '../../modules/messaging/messaging.schema.js';
import { createRatingSchema, reportRatingSchema } from '../../modules/ratings/ratings.schema.js';
import {
  addInternalNoteSchema,
  addTicketAttachmentSchema,
  addTicketMessageSchema,
  assignSupportTicketSchema,
  createSupportTicketSchema,
  escalateSupportTicketSchema,
  resolveSupportTicketSchema,
  updateSupportPrioritySchema,
} from '../../modules/support/support.schema.js';
import {
  adminReasonBodySchema,
  adminReviewBookingBodySchema,
  assignPlatformRoleBodySchema,
} from '../../modules/admin/admin.schema.js';
import { upsertFeatureFlagBodySchema } from '../../modules/feature-flags/feature-flags.schema.js';
import {
  createModerationCaseBodySchema,
  moderateConversationBodySchema,
  moderateRatingBodySchema,
  reviewModerationCaseBodySchema,
} from '../../modules/moderation/moderation.schema.js';
import {
  registerDeviceTokenSchema,
  updateNotificationPreferencesSchema,
} from '../../modules/notifications/notifications.schema.js';
import {
  resolveDiscrepancyBodySchema,
  runReconciliationBodySchema,
} from '../../modules/reconciliation/reconciliation.schema.js';
import {
  alertActionBodySchema,
  createSecurityAlertBodySchema,
  retentionSweepBodySchema,
} from '../../modules/security-operations/security-operations.schema.js';
import {
  assignSosSchema,
  createSosSchema,
  resolveSosSchema,
  sosActionNotesSchema,
} from '../../modules/sos/sos.schema.js';
import {
  ingestLocationSchema,
  trackingLifecycleSchema,
} from '../../modules/tracking/tracking.schema.js';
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
  listMyDocumentsQuerySchema,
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
  summary:
    'Get authenticated user profile, active agency memberships, and server-derived platform roles/permissions',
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
  method: 'get',
  path: '/agencies/{agencyId}/drivers',
  tags: ['Agency Members'],
  summary: 'List agency driver records with onboarding and approval status',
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
  path: '/documents/mine',
  tags: ['Documents'],
  summary: 'List confirmed storage documents owned by the authenticated user',
  security: authSecurity,
  request: { query: listMyDocumentsQuerySchema },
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
  path: '/vehicles',
  tags: ['Vehicles'],
  summary: 'List vehicles scoped to authenticated driver or authorized agencyId',
  security: authSecurity,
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
  path: '/journeys/agencies/{agencyId}',
  tags: ['Journeys'],
  summary: 'List agency journeys with strict tenant isolation',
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
  summary:
    'List booking requests for the authenticated driver journeys (includes privacy-safe passenger summary)',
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
  summary: 'Create a payment order for an ACCEPTED booking with non-secret checkout configuration',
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
  path: '/payments/me',
  tags: ['Payments'],
  summary: 'List authenticated user payment and refund history',
  security: authSecurity,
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
  summary:
    'Retrieve driver ledger balance, gross/commission/net earnings breakdown, pending/completed settlement totals, settlement records, and ledger transaction history',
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

// Maps & Location Services (Google Places API New, Geocoding API, Routes API)
openApiRegistry.registerPath({
  method: 'post',
  path: '/maps/places/autocomplete',
  tags: ['Maps'],
  summary: 'Search place autocomplete suggestions via server-side Google Places API (New)',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: placesAutocompleteSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/maps/places/details',
  tags: ['Maps'],
  summary: 'Resolve coordinates and formatted address for a Place ID via Google Places API (New)',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: placeDetailsSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/maps/geocode',
  tags: ['Maps'],
  summary: 'Convert a human-readable street address to coordinates via Google Geocoding API',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: geocodeSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/maps/reverse-geocode',
  tags: ['Maps'],
  summary: 'Convert coordinates to a formatted address via Google Geocoding API',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: reverseGeocodeSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/maps/routes/preview',
  tags: ['Maps'],
  summary: 'Calculate road route geometry, distance, and duration via configured MapsProvider',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: routePreviewSchema } } } },
  responses: defaultResponses,
});

// Phase 5 — Realtime Tracking, Messaging, SOS, Ratings, Support & Notifications
openApiRegistry.registerPath({
  method: 'post',
  path: '/tracking/location',
  tags: ['Tracking'],
  summary: 'Ingest authenticated driver GPS location with anti-spoofing and approximate ETA',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: ingestLocationSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/tracking/journeys/{journeyId}/lifecycle',
  tags: ['Tracking'],
  summary: 'Advance driver journey tracking lifecycle state and emit realtime events',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: trackingLifecycleSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/tracking/journeys/{journeyId}',
  tags: ['Tracking'],
  summary: 'Retrieve current journey tracking status and latest live location (participant only)',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/tracking/journeys/{journeyId}/history',
  tags: ['Tracking'],
  summary: 'Retrieve bounded historical GPS breadcrumbs within retention window',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/conversations',
  tags: ['Messaging'],
  summary: 'Create or open booking-scoped passenger-driver conversation',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: createConversationSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/conversations',
  tags: ['Messaging'],
  summary: 'List private conversations for authenticated participant',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/conversations/{conversationId}/messages',
  tags: ['Messaging'],
  summary: 'List paginated messages in a participant conversation',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/conversations/{conversationId}/messages',
  tags: ['Messaging'],
  summary: 'Send idempotent sanitized message in a booking conversation',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: sendMessageSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/conversations/{conversationId}/read',
  tags: ['Messaging'],
  summary: 'Mark peer messages read and emit read receipts',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/conversations/{conversationId}/report',
  tags: ['Messaging'],
  summary: 'Report abuse in a conversation',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: reportConversationSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/sos',
  tags: ['SOS & Safety'],
  summary: 'Trigger emergency SOS incident (location permission optional)',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: createSosSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/sos/me',
  tags: ['SOS & Safety'],
  summary: 'List user SOS incidents',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/sos/{incidentId}',
  tags: ['SOS & Safety'],
  summary: 'Get SOS incident details (strict participant, agency manager, or safety role gate)',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/sos/{incidentId}/acknowledge',
  tags: ['SOS & Safety'],
  summary: 'Acknowledge SOS incident (platform safety or agency manager)',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: sosActionNotesSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/sos/{incidentId}/escalate',
  tags: ['SOS & Safety'],
  summary: 'Escalate active SOS incident',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: sosActionNotesSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/sos/{incidentId}/resolve',
  tags: ['SOS & Safety'],
  summary: 'Resolve or mark false alarm (platform safety roles only)',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: resolveSosSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/sos/{incidentId}/close',
  tags: ['SOS & Safety'],
  summary: 'Close resolved SOS incident (platform safety roles only)',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: sosActionNotesSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/ratings',
  tags: ['Ratings'],
  summary: 'Submit post-completion booking rating (1-5)',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: createRatingSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/ratings/users/{userId}',
  tags: ['Ratings'],
  summary: 'Get sanitized user aggregate rating and reviews',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/ratings/bookings/{bookingId}',
  tags: ['Ratings'],
  summary: 'Get ratings submitted for a booking (participants/agency admin)',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/ratings/{ratingId}/report',
  tags: ['Ratings'],
  summary: 'Flag rating for moderation review',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: reportRatingSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/support/tickets',
  tags: ['Support'],
  summary: 'Create passenger, driver, or agency support ticket',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: createSupportTicketSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/support/tickets/me',
  tags: ['Support'],
  summary: 'List support tickets created by authenticated user',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/support/tickets/{ticketId}',
  tags: ['Support'],
  summary: 'Get support ticket detail (internal notes stripped for non-staff)',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/support/tickets/{ticketId}/messages',
  tags: ['Support'],
  summary: 'Reply to support ticket thread',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: addTicketMessageSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/support/tickets/{ticketId}/attachments',
  tags: ['Support'],
  summary: 'Attach metadata/private storage reference to support ticket',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: addTicketAttachmentSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/support/tickets/{ticketId}/internal-notes',
  tags: ['Support'],
  summary: 'Add internal staff note (support/platform staff only)',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: addInternalNoteSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/support/tickets/{ticketId}/resolve',
  tags: ['Support'],
  summary: 'Resolve or close support ticket (support/platform staff only)',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: resolveSupportTicketSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/notifications',
  tags: ['Notifications'],
  summary: 'List user in-app notification records',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/notifications/{notificationId}/read',
  tags: ['Notifications'],
  summary: 'Mark notification read',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/notifications/preferences',
  tags: ['Notifications'],
  summary: 'Get notification channel & emergency contact preferences',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'put',
  path: '/notifications/preferences',
  tags: ['Notifications'],
  summary: 'Update notification channel & emergency contact preferences',
  security: authSecurity,
  request: {
    body: { content: { 'application/json': { schema: updateNotificationPreferencesSchema } } },
  },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/notifications/device-tokens',
  tags: ['Notifications'],
  summary: 'Register push notification device token (FCM/APNs/Web)',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: registerDeviceTokenSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'delete',
  path: '/notifications/device-tokens/{tokenId}',
  tags: ['Notifications'],
  summary: 'Revoke push notification device token',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/notifications/push-config',
  tags: ['Notifications'],
  summary: 'Get public Firebase Web SDK and VAPID push configuration (no private secrets)',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/notifications/analytics',
  tags: ['Notifications'],
  summary: 'Get notification channel delivery analytics (platform staff)',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/support/tickets/{ticketId}/assign',
  tags: ['Support'],
  summary: 'Assign support ticket to staff agent',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: assignSupportTicketSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'patch',
  path: '/support/tickets/{ticketId}/priority',
  tags: ['Support'],
  summary: 'Update support ticket priority',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: updateSupportPrioritySchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/support/tickets/{ticketId}/escalate',
  tags: ['Support'],
  summary: 'Escalate support ticket priority/status',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: escalateSupportTicketSchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/sos/{incidentId}/assign',
  tags: ['SOS'],
  summary: 'Assign SOS incident handler',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: assignSosSchema } } } },
  responses: defaultResponses,
});

// Phase 6 — Platform Administration
openApiRegistry.registerPath({
  method: 'get',
  path: '/admin/overview',
  tags: ['Platform Admin'],
  summary: 'Get platform-wide operational overview metrics',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/admin/users',
  tags: ['Platform Admin'],
  summary: 'Paginated platform users listing',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/admin/users/{userId}/suspend',
  tags: ['Platform Admin'],
  summary: 'Suspend user account (audited with mandatory reason)',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: adminReasonBodySchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/admin/users/{userId}/reactivate',
  tags: ['Platform Admin'],
  summary: 'Reactivate suspended user account',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: adminReasonBodySchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/admin/agencies/{agencyId}/suspend',
  tags: ['Platform Admin'],
  summary: 'Suspend agency operations',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: adminReasonBodySchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/admin/agencies/{agencyId}/reactivate',
  tags: ['Platform Admin'],
  summary: 'Reactivate agency operations',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: adminReasonBodySchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/admin/bookings/{bookingId}/review',
  tags: ['Platform Admin'],
  summary: 'Review suspicious booking with audit log & optional security alert',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: adminReviewBookingBodySchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/admin/roles',
  tags: ['Platform Admin'],
  summary: 'Assign configurable platform role & permissions policy',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: assignPlatformRoleBodySchema } } } },
  responses: defaultResponses,
});

// Phase 6 — Finance Operations & Reconciliation
openApiRegistry.registerPath({
  method: 'get',
  path: '/finance-ops/dashboard',
  tags: ['Finance Operations'],
  summary: 'Currency-aware financial dashboard summary',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/finance-ops/commissions',
  tags: ['Finance Operations'],
  summary: 'Date-range platform & agency commission report',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/reconciliation/run',
  tags: ['Reconciliation'],
  summary: 'Run payment gateway reconciliation comparison',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: runReconciliationBodySchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/reconciliation/discrepancies/{discrepancyId}/resolve',
  tags: ['Reconciliation'],
  summary: 'Resolve reconciliation discrepancy with optional compensating ledger journal entry',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: resolveDiscrepancyBodySchema } } } },
  responses: defaultResponses,
});

// Phase 6 — Security Operations
openApiRegistry.registerPath({
  method: 'get',
  path: '/security-ops/audit-logs',
  tags: ['Security Operations'],
  summary: 'Search sanitized audit logs',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/security-ops/summary',
  tags: ['Security Operations'],
  summary: 'Security threats, failed logins, webhook failures & abuse summary',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/security-ops/alerts',
  tags: ['Security Operations'],
  summary: 'Create security alert',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: createSecurityAlertBodySchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/security-ops/alerts/{alertId}/resolve',
  tags: ['Security Operations'],
  summary: 'Resolve security alert',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: alertActionBodySchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/security-ops/retention/sweep',
  tags: ['Security Operations'],
  summary: 'Execute security alert and audit retention sweep',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: retentionSweepBodySchema } } } },
  responses: defaultResponses,
});

// Phase 6 — Moderation
openApiRegistry.registerPath({
  method: 'get',
  path: '/moderation/cases',
  tags: ['Moderation'],
  summary: 'List moderation cases',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/moderation/cases',
  tags: ['Moderation'],
  summary: 'Create moderation case',
  security: authSecurity,
  request: {
    body: { content: { 'application/json': { schema: createModerationCaseBodySchema } } },
  },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/moderation/cases/{caseId}/review',
  tags: ['Moderation'],
  summary: 'Review moderation case',
  security: authSecurity,
  request: {
    body: { content: { 'application/json': { schema: reviewModerationCaseBodySchema } } },
  },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/moderation/ratings/{ratingId}/review',
  tags: ['Moderation'],
  summary: 'Moderate reported rating',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: moderateRatingBodySchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'post',
  path: '/moderation/conversations/{conversationId}/review',
  tags: ['Moderation'],
  summary: 'Moderate reported conversation',
  security: authSecurity,
  request: {
    body: { content: { 'application/json': { schema: moderateConversationBodySchema } } },
  },
  responses: defaultResponses,
});

// Phase 6 — Analytics
openApiRegistry.registerPath({
  method: 'get',
  path: '/analytics/platform/overview',
  tags: ['Analytics'],
  summary: 'Platform-wide analytics overview (SQL aggregated, currency & timezone aware)',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/analytics/platform/drivers/utilization',
  tags: ['Analytics'],
  summary: 'Paginated driver seat & journey utilization report',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/analytics/platform/agencies/performance',
  tags: ['Analytics'],
  summary: 'Paginated agency performance report',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/analytics/agency/overview',
  tags: ['Analytics'],
  summary: 'Tenant-isolated agency analytics overview',
  security: authSecurity,
  responses: defaultResponses,
});

// Phase 6 — Feature Flags & Observability
openApiRegistry.registerPath({
  method: 'get',
  path: '/feature-flags',
  tags: ['Feature Flags'],
  summary: 'List platform feature flags & operational settings',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'put',
  path: '/feature-flags/{key}',
  tags: ['Feature Flags'],
  summary: 'Upsert validated feature flag or operational setting (audited)',
  security: authSecurity,
  request: { body: { content: { 'application/json': { schema: upsertFeatureFlagBodySchema } } } },
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/ops/metrics',
  tags: ['Observability'],
  summary: 'Protected operational metrics endpoint (DB pool, Redis, BullMQ, HTTP, Socket.IO)',
  security: authSecurity,
  responses: defaultResponses,
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/ops/jobs/failed',
  tags: ['Observability'],
  summary: 'List sanitized failed BullMQ jobs',
  security: authSecurity,
  responses: defaultResponses,
});

export function buildOpenApiDocument(serverUrl: string) {
  const generator = new OpenApiGeneratorV31(openApiRegistry.definitions);
  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'ISHAARA Backend API',
      version: '0.6.0',
      description:
        'Centralized Modular Monolith API for ISHAARA Passenger App, Driver App, Agency Owner Dashboard, and Platform Operations.',
    },
    servers: [
      {
        url: serverUrl,
        description: 'Configured application server',
      },
    ],
  });
}
