import { z } from 'zod';
import { errorSchema } from '../auth/auth.schema.js';
import { createBookingsRepo, formatBooking } from './bookings.repo.js';
import { bookingParamsSchema, bookingSchema, updateBookingSchema } from './bookings.schema.js';

/**
 * Team routes (login required) to follow up on "demo later" bookings.
 */
export async function bookingsRoutes(app, { db }) {
  const repo = createBookingsRepo(db);

  app.get('/', {
    preHandler: app.authenticate,
    schema: {
      tags: ['Bookings'],
      summary: 'List scheduled demo requests',
      security: [{ bearerAuth: [] }],
      response: { 200: z.object({ bookings: z.array(bookingSchema) }), 401: errorSchema },
    },
  }, async () => ({ bookings: (await repo.list()).map(formatBooking) }));

  app.patch('/:id', {
    preHandler: app.authenticate,
    schema: {
      tags: ['Bookings'],
      summary: 'Update the follow-up status of a scheduled demo',
      security: [{ bearerAuth: [] }],
      params: bookingParamsSchema,
      body: updateBookingSchema,
      response: { 200: bookingSchema, 401: errorSchema, 404: errorSchema },
    },
  }, async (request) => {
    const updated = await repo.updateStatus(request.params.id, request.body.status);
    if (!updated) throw Object.assign(new Error('Booking not found'), { statusCode: 404 });
    return formatBooking(await repo.getById(request.params.id));
  });
}
