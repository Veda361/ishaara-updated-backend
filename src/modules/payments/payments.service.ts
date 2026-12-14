import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { createPaymentProvider } from '../../config/providers.js';
import { Prisma } from '../../generated/prisma/client.js';
import {
  AgencyRole,
  BookingStatus,
  CancelledByRole,
  PaymentStatus,
  PaymentWebhookStatus,
  RefundStatus,
} from '../../generated/prisma/enums.js';
import {
  enqueueBookingNotificationJob,
  enqueuePaymentReconciliationJob,
  enqueueRefundProcessingJob,
} from '../../jobs/producers/phase4-jobs.js';
import type { PaymentProvider } from '../../providers/payments/payment.provider.js';
import { bookingRealtimePublisher } from '../../realtime/publishers/booking-events.publisher.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../../shared/errors/app-error.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import { assertValidBookingTransition } from '../bookings/booking-state-machine.js';
import { calculateCancellationRefund } from '../bookings/cancellation-policy.js';
import { seatReservationService } from '../bookings/seat-reservation.service.js';
import { metricsRegistry } from '../operational-monitoring/metrics.registry.js';
import { computePaymentSplit, ledgerService } from '../ledger/ledger.service.js';
import type {
  CreatePaymentOrderBody,
  ListMyPaymentsQuery,
  RequestRefundBody,
  VerifyPaymentBody,
} from './payments.schema.js';
import type {
  PaymentCheckoutConfigDto,
  PaymentTransactionDto,
  RefundTransactionDto,
  WebhookHandlingResult,
} from './payments.types.js';

function buildCheckoutConfig(providerName: string): PaymentCheckoutConfigDto {
  return {
    providerName,
    publicKey: providerName === 'razorpay' ? (env.PAYMENT_PUBLIC_KEY ?? null) : null,
  };
}

function formatPayment(record: {
  id: string;
  bookingId: string;
  passengerUserId: string;
  providerName: string;
  providerOrderId: string;
  providerPaymentId: string | null;
  amountMinorUnits: number;
  currency: string;
  status: PaymentStatus;
  isMock: boolean;
  capturedAt: Date | null;
  failedAt: Date | null;
  failureReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}): PaymentTransactionDto {
  return {
    id: record.id,
    bookingId: record.bookingId,
    passengerUserId: record.passengerUserId,
    providerName: record.providerName,
    providerOrderId: record.providerOrderId,
    providerPaymentId: record.providerPaymentId,
    amountMinorUnits: record.amountMinorUnits,
    currency: record.currency,
    status: record.status,
    isMock: record.isMock,
    capturedAt: record.capturedAt ? record.capturedAt.toISOString() : null,
    failedAt: record.failedAt ? record.failedAt.toISOString() : null,
    failureReason: record.failureReason,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

function formatRefund(record: {
  id: string;
  bookingId: string;
  paymentTransactionId: string;
  providerRefundId: string | null;
  amountMinorUnits: number;
  currency: string;
  status: RefundStatus;
  reason: string;
  processedAt: Date | null;
  failureReason: string | null;
  createdAt: Date;
}): RefundTransactionDto {
  return {
    id: record.id,
    bookingId: record.bookingId,
    paymentTransactionId: record.paymentTransactionId,
    providerRefundId: record.providerRefundId,
    amountMinorUnits: record.amountMinorUnits,
    currency: record.currency,
    status: record.status,
    reason: record.reason,
    processedAt: record.processedAt ? record.processedAt.toISOString() : null,
    failureReason: record.failureReason,
    createdAt: record.createdAt.toISOString(),
  };
}

export class PaymentsService {
  constructor(private readonly paymentProvider: PaymentProvider = createPaymentProvider()) {}

  private async hasActiveAgencyAdminAccess(
    tx: Prisma.TransactionClient,
    userId: string,
    agencyId: string,
  ): Promise<boolean> {
    const membership = await tx.agencyMembership.findFirst({
      where: {
        agencyId,
        userId,
        isActive: true,
        role: { in: [AgencyRole.AGENCY_OWNER, AgencyRole.AGENCY_MANAGER] },
        agency: { isActive: true },
      },
      select: { id: true },
    });
    return membership !== null;
  }

  private async capturePaymentInsideTx(
    tx: Prisma.TransactionClient,
    input: {
      paymentId: string;
      providerPaymentId: string;
      actorUserId: string | null;
      reason: string;
      metadata?: { ipAddress?: string | null; requestId?: string | null };
    },
  ): Promise<{
    payment: PaymentTransactionDto;
    alreadyCaptured: boolean;
    driverProfileId: string;
    driverUserId: string;
    seatsRequested: number;
    agencyId: string | null;
  }> {
    const lockedPayments = await tx.$queryRaw<
      Array<{
        id: string;
        bookingId: string;
        passengerUserId: string;
        status: PaymentStatus;
        providerPaymentId: string | null;
        amountMinorUnits: number;
        currency: string;
      }>
    >`
      SELECT "id", "bookingId", "passengerUserId", "status", "providerPaymentId", "amountMinorUnits", "currency"
      FROM "payment_transactions"
      WHERE "id" = ${input.paymentId}::uuid
      FOR UPDATE
    `;

    const lockedPayment = lockedPayments[0];
    if (!lockedPayment) {
      throw new NotFoundError('Payment transaction not found', 'PAYMENT_NOT_FOUND');
    }

    const lockedBookingRows = await tx.$queryRaw<Array<{ id: string; status: BookingStatus }>>`
      SELECT "id", "status"
      FROM "bookings"
      WHERE "id" = ${lockedPayment.bookingId}::uuid
      FOR UPDATE
    `;

    if (!lockedBookingRows[0]) {
      throw new NotFoundError('Booking not found for payment', 'BOOKING_NOT_FOUND');
    }

    const booking = await tx.booking.findUnique({
      where: { id: lockedPayment.bookingId },
      include: {
        journey: {
          select: {
            id: true,
            driverProfileId: true,
            agencyId: true,
            driverProfile: { select: { userId: true } },
          },
        },
      },
    });

    if (!booking) {
      throw new NotFoundError('Booking not found for payment', 'BOOKING_NOT_FOUND');
    }

    if (lockedPayment.status === PaymentStatus.CAPTURED) {
      if (lockedPayment.providerPaymentId === input.providerPaymentId) {
        const currentPayment = await tx.paymentTransaction.findUniqueOrThrow({
          where: { id: lockedPayment.id },
        });
        return {
          payment: formatPayment(currentPayment),
          alreadyCaptured: true,
          driverProfileId: booking.journey.driverProfileId,
          driverUserId: booking.journey.driverProfile.userId,
          seatsRequested: booking.seatsRequested,
          agencyId: booking.agencyId,
        };
      }
      throw new ConflictError(
        'Payment transaction was already captured with a different payment reference',
        'PAYMENT_ALREADY_CAPTURED',
      );
    }

    assertValidBookingTransition(booking.status, BookingStatus.CONFIRMED);
    await seatReservationService.confirmSeatReservation(tx, booking.id);

    const now = new Date();
    const updatedPayment = await tx.paymentTransaction.update({
      where: { id: lockedPayment.id },
      data: {
        status: PaymentStatus.CAPTURED,
        providerPaymentId: input.providerPaymentId,
        capturedAt: now,
      },
    });

    await tx.booking.update({
      where: { id: booking.id },
      data: {
        status: BookingStatus.CONFIRMED,
        confirmedAt: now,
      },
    });

    await tx.bookingStatusHistory.create({
      data: {
        bookingId: booking.id,
        fromStatus: booking.status,
        toStatus: BookingStatus.CONFIRMED,
        actorUserId: input.actorUserId,
        reason: input.reason,
      },
    });

    const split = computePaymentSplit({
      totalAmountMinor: booking.totalAmountMinor,
      subtotalMinor: booking.subtotalMinor,
      platformFeeMinor: booking.platformFeeMinor,
      isAgency: booking.agencyId !== null,
      agencyCommissionBps: env.AGENCY_COMMISSION_BPS,
    });

    await ledgerService.recordPaymentCaptureJournal(
      {
        paymentId: updatedPayment.id,
        bookingId: booking.id,
        currency: updatedPayment.currency,
        driverUserId: booking.journey.driverProfile.userId,
        agencyId: booking.agencyId,
        split,
      },
      tx,
    );

    await recordAuditLog(
      {
        actorId: input.actorUserId,
        agencyId: booking.agencyId,
        action: 'payment.captured',
        entityType: 'PaymentTransaction',
        entityId: updatedPayment.id,
        metadata: {
          bookingId: booking.id,
          amountMinorUnits: updatedPayment.amountMinorUnits,
          currency: updatedPayment.currency,
          isMock: updatedPayment.isMock,
        },
        ipAddress: input.metadata?.ipAddress ?? null,
        requestId: input.metadata?.requestId ?? null,
      },
      tx,
    );

    return {
      payment: formatPayment(updatedPayment),
      alreadyCaptured: false,
      driverProfileId: booking.journey.driverProfileId,
      driverUserId: booking.journey.driverProfile.userId,
      seatsRequested: booking.seatsRequested,
      agencyId: booking.agencyId,
    };
  }

  async createPaymentOrder(
    actor: {
      userId: string;
      metadata?: { ipAddress?: string | null; requestId?: string | null };
    },
    input: CreatePaymentOrderBody,
  ): Promise<{ payment: PaymentTransactionDto; idempotentReplay: boolean }> {
    const existingByKey = await prisma.paymentTransaction.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });

    if (existingByKey) {
      if (existingByKey.passengerUserId !== actor.userId) {
        throw new ConflictError(
          'Idempotency key belongs to another user',
          'IDEMPOTENCY_KEY_CONFLICT',
        );
      }
      return {
        payment: {
          ...formatPayment(existingByKey),
          checkout: buildCheckoutConfig(existingByKey.providerName),
        },
        idempotentReplay: true,
      };
    }

    const booking = await prisma.booking.findUnique({
      where: { id: input.bookingId },
      include: {
        payments: {
          where: { status: PaymentStatus.CAPTURED },
          take: 1,
        },
      },
    });

    if (!booking) {
      throw new NotFoundError('Booking not found', 'BOOKING_NOT_FOUND');
    }

    if (booking.passengerUserId !== actor.userId) {
      throw new ForbiddenError(
        'Only the booking passenger can initiate payment',
        'PAYMENT_ACCESS_DENIED',
      );
    }

    if (booking.status !== BookingStatus.ACCEPTED) {
      throw new ConflictError(
        `Payment can only be initiated for an ACCEPTED booking (current: ${booking.status})`,
        'BOOKING_NOT_PAYABLE',
      );
    }

    if (booking.expiresAt.getTime() <= Date.now()) {
      throw new ConflictError('Booking payment window has expired', 'BOOKING_EXPIRED');
    }

    if (booking.payments.length > 0) {
      throw new ConflictError('Booking already has a captured payment', 'BOOKING_ALREADY_PAID');
    }

    const orderResult = await this.paymentProvider.createOrder({
      amountMinorUnits: booking.totalAmountMinor,
      currency: booking.currency,
      referenceId: booking.id,
      idempotencyKey: input.idempotencyKey,
      metadata: {
        bookingId: booking.id,
        journeyId: booking.journeyId,
      },
    });

    try {
      const created = await prisma.$transaction(async (tx) => {
        const row = await tx.paymentTransaction.create({
          data: {
            bookingId: booking.id,
            passengerUserId: actor.userId,
            providerName: orderResult.providerName,
            providerOrderId: orderResult.providerOrderId,
            amountMinorUnits: orderResult.amountMinorUnits,
            currency: orderResult.currency,
            status: PaymentStatus.CREATED,
            isMock: orderResult.isMock,
            idempotencyKey: input.idempotencyKey,
            metadata: {
              providerStatus: orderResult.status,
            },
          },
        });

        await recordAuditLog(
          {
            actorId: actor.userId,
            agencyId: booking.agencyId,
            action: 'payment.order_created',
            entityType: 'PaymentTransaction',
            entityId: row.id,
            metadata: {
              bookingId: booking.id,
              providerName: row.providerName,
              amountMinorUnits: row.amountMinorUnits,
              isMock: row.isMock,
            },
            ipAddress: actor.metadata?.ipAddress ?? null,
            requestId: actor.metadata?.requestId ?? null,
          },
          tx,
        );

        return row;
      });

      await enqueuePaymentReconciliationJob({ paymentTransactionId: created.id });

      return {
        payment: {
          ...formatPayment(created),
          checkout: buildCheckoutConfig(created.providerName),
        },
        idempotentReplay: false,
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const replay = await prisma.paymentTransaction.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
        });
        if (replay && replay.passengerUserId === actor.userId) {
          return {
            payment: {
              ...formatPayment(replay),
              checkout: buildCheckoutConfig(replay.providerName),
            },
            idempotentReplay: true,
          };
        }
      }
      throw error;
    }
  }

  async verifyAndCapturePayment(
    actor: {
      userId: string;
      metadata?: { ipAddress?: string | null; requestId?: string | null };
    },
    input: VerifyPaymentBody,
  ): Promise<{ payment: PaymentTransactionDto; idempotentReplay: boolean }> {
    const payment = await prisma.paymentTransaction.findUnique({
      where: { id: input.paymentId },
      include: { booking: true },
    });

    if (!payment) {
      throw new NotFoundError('Payment transaction not found', 'PAYMENT_NOT_FOUND');
    }

    if (payment.passengerUserId !== actor.userId) {
      throw new ForbiddenError(
        'You are not authorized to verify this payment',
        'PAYMENT_ACCESS_DENIED',
      );
    }

    if (payment.providerOrderId !== input.providerOrderId) {
      throw new BadRequestError(
        'providerOrderId does not match the payment order',
        [],
        'PAYMENT_ORDER_MISMATCH',
      );
    }

    if (payment.status === PaymentStatus.CAPTURED) {
      if (payment.providerPaymentId === input.providerPaymentId) {
        return { payment: formatPayment(payment), idempotentReplay: true };
      }
      throw new ConflictError(
        'Payment order has already been captured',
        'PAYMENT_ALREADY_CAPTURED',
      );
    }

    const existingWithSameProviderPayment = await prisma.paymentTransaction.findUnique({
      where: { providerPaymentId: input.providerPaymentId },
      select: { id: true },
    });
    if (existingWithSameProviderPayment && existingWithSameProviderPayment.id !== payment.id) {
      throw new ConflictError(
        'Payment reference has already been used by another transaction',
        'PAYMENT_REPLAY_DETECTED',
      );
    }

    const verification = await this.paymentProvider.verifyPayment({
      providerOrderId: input.providerOrderId,
      providerPaymentId: input.providerPaymentId,
      signature: input.signature,
      expectedAmountMinorUnits: payment.amountMinorUnits,
      expectedCurrency: payment.currency,
    });

    if (!verification.verified) {
      throw new UnauthorizedError(
        'Invalid payment verification signature',
        'INVALID_PAYMENT_SIGNATURE',
      );
    }

    if (
      verification.amountMinorUnits !== payment.amountMinorUnits ||
      verification.currency !== payment.currency
    ) {
      throw new ConflictError(
        'Verified payment amount or currency does not match booking order',
        'PAYMENT_AMOUNT_MISMATCH',
      );
    }

    const result = await prisma.$transaction((tx) =>
      this.capturePaymentInsideTx(tx, {
        paymentId: payment.id,
        providerPaymentId: input.providerPaymentId,
        actorUserId: actor.userId,
        reason: 'Payment verified and captured via gateway verification',
        metadata: actor.metadata,
      }),
    );

    if (!result.alreadyCaptured) {
      bookingRealtimePublisher.emitBookingConfirmed({
        bookingId: result.payment.bookingId,
        journeyId: payment.booking.journeyId,
        passengerId: payment.passengerUserId,
        driverId: result.driverProfileId,
        agencyId: result.agencyId,
        seatsReserved: result.seatsRequested,
        correlationId: actor.metadata?.requestId ?? undefined,
      });

      bookingRealtimePublisher.emitPaymentSucceeded({
        paymentId: result.payment.id,
        bookingId: result.payment.bookingId,
        passengerId: payment.passengerUserId,
        driverId: result.driverProfileId,
        agencyId: result.agencyId,
        amountMinorUnits: result.payment.amountMinorUnits,
        correlationId: actor.metadata?.requestId ?? undefined,
      });

      await Promise.all([
        enqueueBookingNotificationJob({
          bookingId: result.payment.bookingId,
          eventType: 'BOOKING_CONFIRMED',
          recipientUserId: payment.passengerUserId,
          idempotencyKey: `booking-confirmed-passenger:${result.payment.bookingId}`,
        }),
        enqueueBookingNotificationJob({
          bookingId: result.payment.bookingId,
          eventType: 'BOOKING_CONFIRMED',
          recipientUserId: result.driverUserId,
          idempotencyKey: `booking-confirmed-driver:${result.payment.bookingId}`,
        }),
      ]);
    }

    return {
      payment: result.payment,
      idempotentReplay: result.alreadyCaptured,
    };
  }

  async handleWebhook(input: {
    providerName: string;
    rawBody?: Buffer;
    rawTextFallback?: string;
    signature?: string;
    metadata?: { ipAddress?: string | null; requestId?: string | null };
  }): Promise<WebhookHandlingResult> {
    if (input.providerName !== this.paymentProvider.name) {
      throw new BadRequestError(
        `Configured payment provider is "${this.paymentProvider.name}", not "${input.providerName}"`,
        [],
        'WEBHOOK_PROVIDER_MISMATCH',
      );
    }

    const payloadBuffer =
      input.rawBody ??
      (input.rawTextFallback ? Buffer.from(input.rawTextFallback, 'utf8') : undefined);

    if (!payloadBuffer || !input.signature) {
      metricsRegistry.recordWebhookEvent('invalidSignature');
      throw new UnauthorizedError(
        'Missing webhook payload or signature header',
        'INVALID_WEBHOOK_SIGNATURE',
      );
    }

    const signatureValid = this.paymentProvider.verifyWebhook(payloadBuffer, input.signature);
    if (!signatureValid) {
      metricsRegistry.recordWebhookEvent('invalidSignature');
      throw new UnauthorizedError('Invalid payment webhook signature', 'INVALID_WEBHOOK_SIGNATURE');
    }

    metricsRegistry.recordWebhookEvent('received');
    const parsed = this.paymentProvider.parseWebhookEvent(payloadBuffer);

    try {
      const txResult = await prisma.$transaction(async (tx) => {
        const webhookRecord = await tx.paymentWebhookEvent.create({
          data: {
            providerName: input.providerName,
            providerEventId: parsed.eventId,
            eventType: parsed.eventType,
            signatureValid: true,
            payload: JSON.parse(payloadBuffer.toString('utf8')) as Prisma.InputJsonValue,
            status: PaymentWebhookStatus.RECEIVED,
          },
        });

        let postCommitEmit: {
          paymentId: string;
          bookingId: string;
          journeyId: string;
          passengerId: string;
          driverId: string;
          agencyId: string | null;
          seatsReserved: number;
          amountMinorUnits: number;
        } | null = null;
        let postCommitLateRefund: {
          refundId: string;
          bookingId: string;
          paymentTransactionId: string;
        } | null = null;

        if (parsed.eventType === 'payment.captured') {
          if (!parsed.providerOrderId || !parsed.providerPaymentId) {
            throw new BadRequestError(
              'payment.captured webhook missing order or payment identifiers',
            );
          }

          const payment = await tx.paymentTransaction.findUnique({
            where: { providerOrderId: parsed.providerOrderId },
            include: {
              booking: {
                include: {
                  seatReservation: true,
                  journey: {
                    select: {
                      agencyId: true,
                      driverProfile: { select: { userId: true } },
                    },
                  },
                },
              },
            },
          });

          if (payment) {
            if (
              parsed.amountMinorUnits !== undefined &&
              parsed.amountMinorUnits !== payment.amountMinorUnits
            ) {
              throw new ConflictError(
                'Webhook captured amount does not match payment transaction',
                'PAYMENT_AMOUNT_MISMATCH',
              );
            }

            if (payment.status !== PaymentStatus.CAPTURED) {
              const bookingCanConfirm =
                payment.booking.status === BookingStatus.ACCEPTED &&
                payment.booking.seatReservation?.status === 'HELD' &&
                payment.booking.seatReservation.expiresAt.getTime() > Date.now();

              if (bookingCanConfirm) {
                const captured = await this.capturePaymentInsideTx(tx, {
                  paymentId: payment.id,
                  providerPaymentId: parsed.providerPaymentId,
                  actorUserId: null,
                  reason: `Captured asynchronously via webhook (${parsed.eventId})`,
                  metadata: input.metadata,
                });

                if (!captured.alreadyCaptured) {
                  postCommitEmit = {
                    paymentId: captured.payment.id,
                    bookingId: captured.payment.bookingId,
                    journeyId: payment.booking.journeyId,
                    passengerId: payment.passengerUserId,
                    driverId: captured.driverProfileId,
                    agencyId: captured.agencyId,
                    seatsReserved: captured.seatsRequested,
                    amountMinorUnits: captured.payment.amountMinorUnits,
                  };
                }
              } else {
                const now = new Date();
                await tx.paymentTransaction.update({
                  where: { id: payment.id },
                  data: {
                    status: PaymentStatus.CAPTURED,
                    providerPaymentId: parsed.providerPaymentId,
                    capturedAt: now,
                  },
                });

                const split = computePaymentSplit({
                  totalAmountMinor: payment.booking.totalAmountMinor,
                  subtotalMinor: payment.booking.subtotalMinor,
                  platformFeeMinor: payment.booking.platformFeeMinor,
                  isAgency: payment.booking.agencyId !== null,
                  agencyCommissionBps: env.AGENCY_COMMISSION_BPS,
                });

                await ledgerService.recordPaymentCaptureJournal(
                  {
                    paymentId: payment.id,
                    bookingId: payment.bookingId,
                    currency: payment.currency,
                    driverUserId: payment.booking.journey.driverProfile.userId,
                    agencyId: payment.booking.agencyId,
                    split,
                  },
                  tx,
                );

                const existingActiveRefund = await tx.refundTransaction.findFirst({
                  where: {
                    bookingId: payment.bookingId,
                    status: {
                      in: [RefundStatus.REQUESTED, RefundStatus.PROCESSING, RefundStatus.SUCCEEDED],
                    },
                  },
                  select: { id: true },
                });

                if (!existingActiveRefund) {
                  const refundRow = await tx.refundTransaction.create({
                    data: {
                      bookingId: payment.bookingId,
                      paymentTransactionId: payment.id,
                      requestedByUserId: null,
                      amountMinorUnits: payment.amountMinorUnits,
                      currency: payment.currency,
                      status: RefundStatus.REQUESTED,
                      reason: `LATE_WEBHOOK_CAPTURE_AUTO_REFUND (booking ${payment.booking.status})`,
                      idempotencyKey: `late-capture-refund:${payment.id}`,
                    },
                    select: { id: true },
                  });
                  postCommitLateRefund = {
                    refundId: refundRow.id,
                    bookingId: payment.bookingId,
                    paymentTransactionId: payment.id,
                  };
                }

                await recordAuditLog(
                  {
                    actorId: null,
                    agencyId: payment.booking.agencyId,
                    action: 'payment.late_capture_auto_refund',
                    entityType: 'PaymentTransaction',
                    entityId: payment.id,
                    metadata: {
                      bookingId: payment.bookingId,
                      bookingStatus: payment.booking.status,
                      providerEventId: parsed.eventId,
                    },
                    ipAddress: input.metadata?.ipAddress ?? null,
                    requestId: input.metadata?.requestId ?? null,
                  },
                  tx,
                );
              }
            }
          }
        } else if (parsed.eventType === 'payment.failed') {
          if (parsed.providerOrderId) {
            const payment = await tx.paymentTransaction.findUnique({
              where: { providerOrderId: parsed.providerOrderId },
            });
            if (
              payment &&
              (payment.status === PaymentStatus.CREATED || payment.status === PaymentStatus.PENDING)
            ) {
              await tx.paymentTransaction.update({
                where: { id: payment.id },
                data: {
                  status: PaymentStatus.FAILED,
                  failedAt: new Date(),
                  failureReason: parsed.failureReason ?? 'Gateway reported payment failure',
                },
              });
            }
          }
        } else {
          // refund.processed
          if (parsed.providerRefundId) {
            const refund = await tx.refundTransaction.findUnique({
              where: { providerRefundId: parsed.providerRefundId },
            });
            if (refund && refund.status !== RefundStatus.SUCCEEDED) {
              await this.finalizeRefundInsideTx(tx, refund.id, parsed.providerRefundId);
            }
          }
        }

        await tx.paymentWebhookEvent.update({
          where: { id: webhookRecord.id },
          data: {
            status: PaymentWebhookStatus.PROCESSED,
            processedAt: new Date(),
          },
        });

        return {
          status: PaymentWebhookStatus.PROCESSED,
          postCommitEmit,
          postCommitLateRefund,
        };
      });

      if (txResult.postCommitLateRefund) {
        await enqueueRefundProcessingJob({
          refundId: txResult.postCommitLateRefund.refundId,
          bookingId: txResult.postCommitLateRefund.bookingId,
          paymentTransactionId: txResult.postCommitLateRefund.paymentTransactionId,
        });
      }

      if (txResult.postCommitEmit) {
        bookingRealtimePublisher.emitBookingConfirmed({
          bookingId: txResult.postCommitEmit.bookingId,
          journeyId: txResult.postCommitEmit.journeyId,
          passengerId: txResult.postCommitEmit.passengerId,
          driverId: txResult.postCommitEmit.driverId,
          agencyId: txResult.postCommitEmit.agencyId,
          seatsReserved: txResult.postCommitEmit.seatsReserved,
          correlationId: input.metadata?.requestId ?? undefined,
        });
        bookingRealtimePublisher.emitPaymentSucceeded({
          paymentId: txResult.postCommitEmit.paymentId,
          bookingId: txResult.postCommitEmit.bookingId,
          passengerId: txResult.postCommitEmit.passengerId,
          driverId: txResult.postCommitEmit.driverId,
          agencyId: txResult.postCommitEmit.agencyId,
          amountMinorUnits: txResult.postCommitEmit.amountMinorUnits,
          correlationId: input.metadata?.requestId ?? undefined,
        });
      }

      metricsRegistry.recordWebhookEvent('processed');
      return {
        accepted: true,
        duplicate: false,
        eventId: parsed.eventId,
        eventType: parsed.eventType,
        status: txResult.status,
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return {
          accepted: true,
          duplicate: true,
          eventId: parsed.eventId,
          eventType: parsed.eventType,
          status: PaymentWebhookStatus.IGNORED,
        };
      }
      metricsRegistry.recordWebhookEvent('failed');
      throw error;
    }
  }

  async getPaymentById(
    actorUserId: string,
    paymentId: string,
  ): Promise<PaymentTransactionDto & { refunds: RefundTransactionDto[] }> {
    const payment = await prisma.paymentTransaction.findUnique({
      where: { id: paymentId },
      include: {
        booking: {
          include: {
            journey: {
              select: {
                agencyId: true,
                driverProfile: { select: { userId: true } },
              },
            },
          },
        },
        refunds: { orderBy: { createdAt: 'desc' } },
      },
    });

    if (!payment) {
      throw new NotFoundError('Payment transaction not found', 'PAYMENT_NOT_FOUND');
    }

    const isPassenger = payment.passengerUserId === actorUserId;
    const isDriverOwner = payment.booking.journey.driverProfile.userId === actorUserId;
    const isAgencyAdmin = payment.booking.agencyId
      ? await this.hasActiveAgencyAdminAccess(prisma, actorUserId, payment.booking.agencyId)
      : false;

    if (!isPassenger && !isDriverOwner && !isAgencyAdmin) {
      throw new ForbiddenError('You do not have access to this payment', 'PAYMENT_ACCESS_DENIED');
    }

    return {
      ...formatPayment(payment),
      refunds: payment.refunds.map(formatRefund),
    };
  }

  async listMyPayments(
    actorUserId: string,
    query: ListMyPaymentsQuery,
  ): Promise<{
    items: Array<PaymentTransactionDto & { refunds: RefundTransactionDto[] }>;
    total: number;
  }> {
    const where: Prisma.PaymentTransactionWhereInput = {
      passengerUserId: actorUserId,
      ...(query.status ? { status: query.status } : {}),
    };

    const [rows, total] = await Promise.all([
      prisma.paymentTransaction.findMany({
        where,
        include: { refunds: true },
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.paymentTransaction.count({ where }),
    ]);

    return {
      items: rows.map((row) => ({
        ...formatPayment(row),
        refunds: row.refunds.map(formatRefund),
      })),
      total,
    };
  }

  private async finalizeRefundInsideTx(
    tx: Prisma.TransactionClient,
    refundId: string,
    providerRefundId: string,
  ): Promise<RefundTransactionDto> {
    const lockedRefundRows = await tx.$queryRaw<
      Array<{
        id: string;
        status: RefundStatus;
      }>
    >`
      SELECT "id", "status"
      FROM "refund_transactions"
      WHERE "id" = ${refundId}::uuid
      FOR UPDATE
    `;

    const lockedRefund = lockedRefundRows[0];
    if (!lockedRefund) {
      throw new NotFoundError('Refund transaction not found', 'REFUND_NOT_FOUND');
    }

    const refund = await tx.refundTransaction.findUniqueOrThrow({
      where: { id: refundId },
      include: {
        paymentTransaction: {
          select: {
            id: true,
            amountMinorUnits: true,
          },
        },
        booking: {
          include: {
            journey: {
              select: {
                agencyId: true,
                driverProfile: { select: { userId: true } },
              },
            },
          },
        },
      },
    });

    if (lockedRefund.status === RefundStatus.SUCCEEDED) {
      return formatRefund(refund);
    }

    const updated = await tx.refundTransaction.update({
      where: { id: refund.id },
      data: {
        status: RefundStatus.SUCCEEDED,
        providerRefundId,
        processedAt: new Date(),
      },
    });

    await tx.paymentTransaction.update({
      where: { id: refund.paymentTransaction.id },
      data: {
        status:
          updated.amountMinorUnits >= refund.paymentTransaction.amountMinorUnits
            ? PaymentStatus.REFUNDED
            : PaymentStatus.PARTIALLY_REFUNDED,
      },
    });

    const originalSplit = computePaymentSplit({
      totalAmountMinor: refund.booking.totalAmountMinor,
      subtotalMinor: refund.booking.subtotalMinor,
      platformFeeMinor: refund.booking.platformFeeMinor,
      isAgency: refund.booking.agencyId !== null,
      agencyCommissionBps: env.AGENCY_COMMISSION_BPS,
    });

    await ledgerService.recordRefundJournal(
      {
        refundId: updated.id,
        bookingId: refund.bookingId,
        currency: updated.currency,
        refundAmountMinor: updated.amountMinorUnits,
        originalSplit,
        driverUserId: refund.booking.journey.driverProfile.userId,
        agencyId: refund.booking.agencyId,
      },
      tx,
    );

    return formatRefund(updated);
  }

  async processPendingRefund(refundId: string): Promise<RefundTransactionDto> {
    const existing = await prisma.refundTransaction.findUnique({
      where: { id: refundId },
      include: {
        paymentTransaction: true,
      },
    });

    if (!existing) {
      throw new NotFoundError('Refund transaction not found', 'REFUND_NOT_FOUND');
    }

    if (existing.status === RefundStatus.SUCCEEDED) {
      return formatRefund(existing);
    }

    if (!existing.paymentTransaction.providerPaymentId) {
      throw new ConflictError(
        'Cannot refund payment without providerPaymentId',
        'PAYMENT_NOT_CAPTURED',
      );
    }

    const gatewayRefund = await this.paymentProvider.createRefund({
      providerPaymentId: existing.paymentTransaction.providerPaymentId,
      amountMinorUnits: existing.amountMinorUnits,
      currency: existing.currency,
      idempotencyKey: existing.idempotencyKey,
      reason: existing.reason,
    });

    if (gatewayRefund.status === 'processing') {
      const markedProcessing = await prisma.refundTransaction.update({
        where: { id: existing.id },
        data: {
          status: RefundStatus.PROCESSING,
          providerRefundId: gatewayRefund.providerRefundId,
        },
      });
      return formatRefund(markedProcessing);
    }

    return prisma.$transaction((tx) =>
      this.finalizeRefundInsideTx(tx, existing.id, gatewayRefund.providerRefundId),
    );
  }

  async reconcilePaymentTransaction(paymentTransactionId: string): Promise<void> {
    const payment = await prisma.paymentTransaction.findUnique({
      where: { id: paymentTransactionId },
      select: {
        id: true,
        providerOrderId: true,
        status: true,
        amountMinorUnits: true,
        currency: true,
      },
    });

    if (
      !payment ||
      (payment.status !== PaymentStatus.CREATED && payment.status !== PaymentStatus.PENDING)
    ) {
      return;
    }

    const remote = await this.paymentProvider.getPaymentStatus(payment.providerOrderId);

    if (remote.status === 'captured' && remote.providerPaymentId) {
      await prisma.$transaction((tx) =>
        this.capturePaymentInsideTx(tx, {
          paymentId: payment.id,
          providerPaymentId: remote.providerPaymentId ?? `reconciled_${payment.providerOrderId}`,
          actorUserId: null,
          reason: 'Reconciled captured payment from payment provider status poll',
        }),
      );
      return;
    }

    if (remote.status === 'failed') {
      await prisma.paymentTransaction.updateMany({
        where: {
          id: payment.id,
          status: { in: [PaymentStatus.CREATED, PaymentStatus.PENDING] },
        },
        data: {
          status: PaymentStatus.FAILED,
          failedAt: new Date(),
          failureReason: 'Payment reported as failed during reconciliation',
        },
      });
    }
  }

  async requestRefund(
    actor: {
      userId: string;
      metadata?: { ipAddress?: string | null; requestId?: string | null };
    },
    input: RequestRefundBody,
  ): Promise<{ refund: RefundTransactionDto; idempotentReplay: boolean }> {
    const existingByKey = await prisma.refundTransaction.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });

    if (existingByKey) {
      if (existingByKey.requestedByUserId && existingByKey.requestedByUserId !== actor.userId) {
        throw new ConflictError(
          'Idempotency key belongs to another user',
          'IDEMPOTENCY_KEY_CONFLICT',
        );
      }
      return { refund: formatRefund(existingByKey), idempotentReplay: true };
    }

    const createdRefund = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "bookings" WHERE "id" = ${input.bookingId}::uuid FOR UPDATE
      `;

      const booking = await tx.booking.findUnique({
        where: { id: input.bookingId },
        include: {
          journey: {
            select: {
              departureTime: true,
              agencyId: true,
              driverProfile: { select: { userId: true } },
            },
          },
          payments: {
            where: { status: PaymentStatus.CAPTURED },
            orderBy: { capturedAt: 'desc' },
            take: 1,
          },
          refunds: {
            where: {
              status: {
                in: [RefundStatus.REQUESTED, RefundStatus.PROCESSING, RefundStatus.SUCCEEDED],
              },
            },
          },
        },
      });

      if (!booking) {
        throw new NotFoundError('Booking not found', 'BOOKING_NOT_FOUND');
      }

      const isPassenger = booking.passengerUserId === actor.userId;
      const isDriver = booking.journey.driverProfile.userId === actor.userId;
      const isAgencyAdmin = booking.agencyId
        ? await this.hasActiveAgencyAdminAccess(tx, actor.userId, booking.agencyId)
        : false;

      if (!isPassenger && !isDriver && !isAgencyAdmin) {
        throw new ForbiddenError(
          'You are not authorized to request a refund for this booking',
          'REFUND_ACCESS_DENIED',
        );
      }

      if (booking.status !== BookingStatus.CANCELLED) {
        throw new ConflictError(
          'Booking must be cancelled before a refund can be issued',
          'BOOKING_NOT_CANCELLED',
        );
      }

      const capturedPayment = booking.payments[0];
      if (!capturedPayment) {
        throw new ConflictError(
          'No captured payment exists for this booking',
          'NO_CAPTURED_PAYMENT',
        );
      }

      if (booking.refunds.length > 0) {
        throw new ConflictError(
          'A refund already exists or has already been processed for this booking',
          'DUPLICATE_REFUND',
        );
      }

      const refundCalc = calculateCancellationRefund({
        cancelledBy: booking.cancelledByRole ?? CancelledByRole.PASSENGER,
        totalPaidMinor: capturedPayment.amountMinorUnits,
        departureTime: booking.journey.departureTime,
        cancelledAt: booking.cancelledAt ?? new Date(),
      });

      if (!refundCalc.eligibleForRefund || refundCalc.refundAmountMinor <= 0) {
        throw new ConflictError(
          `Cancellation policy "${refundCalc.policyCode}" does not permit a refund for this booking`,
          'REFUND_NOT_ELIGIBLE',
        );
      }

      const row = await tx.refundTransaction.create({
        data: {
          bookingId: booking.id,
          paymentTransactionId: capturedPayment.id,
          requestedByUserId: actor.userId,
          amountMinorUnits: refundCalc.refundAmountMinor,
          currency: capturedPayment.currency,
          status: RefundStatus.REQUESTED,
          reason: `${refundCalc.policyCode}: ${input.reason}`,
          idempotencyKey: input.idempotencyKey,
        },
      });

      await recordAuditLog(
        {
          actorId: actor.userId,
          agencyId: booking.agencyId,
          action: 'payment.refund_requested',
          entityType: 'RefundTransaction',
          entityId: row.id,
          metadata: {
            bookingId: booking.id,
            amountMinorUnits: row.amountMinorUnits,
            policyCode: refundCalc.policyCode,
          },
          ipAddress: actor.metadata?.ipAddress ?? null,
          requestId: actor.metadata?.requestId ?? null,
        },
        tx,
      );

      return row;
    });

    const processed = await this.processPendingRefund(createdRefund.id);

    await enqueueBookingNotificationJob({
      bookingId: processed.bookingId,
      eventType: 'REFUND_PROCESSED',
      recipientUserId: actor.userId,
      idempotencyKey: `refund-processed:${processed.id}`,
    });

    return { refund: processed, idempotentReplay: false };
  }
}

export const paymentsService = new PaymentsService();
