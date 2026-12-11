import { z } from 'zod';

export const BOOKING_STATUSES = ['new', 'contacted', 'completed', 'cancelled'];

// Allow a little clock skew between the visitor's browser and the server.
const CLOCK_SKEW_MS = 5 * 60 * 1000;

export const createBookingSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  email: z.email().max(254),
  phone: z.string().trim().max(40).regex(/^[0-9+()\-.\s]*$/, 'Invalid phone number').optional(),
  preferredAt: z.iso.datetime({ offset: true }).refine(
    (value) => new Date(value).getTime() > Date.now() - CLOCK_SKEW_MS,
    'Choose a date and time in the future',
  ),
  timezone: z.string().trim().max(64).optional(),
  notes: z.string().trim().max(1000).optional(),
});

export const bookingSchema = z.object({
  id: z.uuid(),
  productId: z.uuid(),
  productName: z.string(),
  name: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  preferredAt: z.iso.datetime(),
  timezone: z.string().nullable(),
  notes: z.string().nullable(),
  status: z.enum(BOOKING_STATUSES),
  confirmationSentAt: z.iso.datetime().nullable(),
  reminderSentAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

export const updateBookingSchema = z.strictObject({
  status: z.enum(BOOKING_STATUSES),
});

export const bookingParamsSchema = z.strictObject({
  id: z.uuid(),
});
