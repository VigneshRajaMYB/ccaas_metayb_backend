import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { createOrm, demoBookings, products } from '../../db/index.js';

const columns = {
  id: demoBookings.id,
  product_id: demoBookings.product_id,
  product_name: products.name,
  name: demoBookings.name,
  email: demoBookings.email,
  phone: demoBookings.phone,
  preferred_at: demoBookings.preferred_at,
  timezone: demoBookings.timezone,
  notes: demoBookings.notes,
  status: demoBookings.status,
  confirmation_sent_at: demoBookings.confirmation_sent_at,
  reminder_sent_at: demoBookings.reminder_sent_at,
  created_at: demoBookings.created_at,
};

export function formatBooking(row) {
  return {
    id: row.id,
    productId: row.product_id,
    productName: row.product_name,
    name: row.name,
    email: row.email,
    phone: row.phone ?? null,
    preferredAt: row.preferred_at.toISOString(),
    timezone: row.timezone ?? null,
    notes: row.notes ?? null,
    status: row.status,
    confirmationSentAt: row.confirmation_sent_at ? row.confirmation_sent_at.toISOString() : null,
    reminderSentAt: row.reminder_sent_at ? row.reminder_sent_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
  };
}

/**
 * Drizzle repository for "demo later" bookings.
 */
export function createBookingsRepo(db) {
  const orm = createOrm(db);
  const selectWithProduct = () =>
    orm.select(columns).from(demoBookings).innerJoin(products, eq(products.id, demoBookings.product_id));

  return {
    async create({ productId, name, email, phone, preferredAt, timezone, notes }) {
      const id = randomUUID();
      await orm.insert(demoBookings).values({
        id,
        product_id: productId,
        name,
        email: email.toLowerCase(),
        phone: phone || null,
        preferred_at: new Date(preferredAt),
        timezone: timezone || null,
        notes: notes || null,
      });
      return id;
    },

    async list() {
      return selectWithProduct().orderBy(asc(demoBookings.preferred_at));
    },

    async getById(id) {
      const [row] = await selectWithProduct().where(eq(demoBookings.id, id)).limit(1);
      return row ?? null;
    },

    async updateStatus(id, status) {
      const updated = await orm
        .update(demoBookings)
        .set({ status, updated_at: new Date() })
        .where(eq(demoBookings.id, id))
        .returning({ id: demoBookings.id });
      return updated.length > 0;
    },

    async markConfirmationSent(id) {
      await orm
        .update(demoBookings)
        .set({ confirmation_sent_at: new Date(), updated_at: new Date() })
        .where(eq(demoBookings.id, id));
    },

    async findAndClaimDueReminders({ leadMinutes = 3, graceMinutes = 10, maxAttempts = 3, limit = 20 } = {}) {
      const result = await db.query(
        `WITH due AS (
           SELECT db2.id
           FROM demo_bookings db2
           WHERE db2.reminder_sent_at IS NULL
             AND db2.status NOT IN ('cancelled', 'completed')
             AND db2.reminder_attempts < $1
             AND db2.preferred_at <= NOW() + ($2 * INTERVAL '1 minute')
             AND db2.preferred_at >= NOW() - ($3 * INTERVAL '1 minute')
           ORDER BY db2.preferred_at ASC
           LIMIT $4
           FOR UPDATE SKIP LOCKED
         )
         UPDATE demo_bookings b
         SET reminder_attempts = b.reminder_attempts + 1,
             updated_at = NOW()
         FROM due, products p
         WHERE b.id = due.id
           AND p.id = b.product_id
         RETURNING b.id, b.product_id, p.name AS product_name, b.name, b.email, b.preferred_at, b.timezone, b.notes`,
        [maxAttempts, leadMinutes, graceMinutes, limit],
      );
      return result.rows;
    },

    async markReminderSent(id) {
      await orm
        .update(demoBookings)
        .set({ reminder_sent_at: new Date(), reminder_error: null, updated_at: new Date() })
        .where(eq(demoBookings.id, id));
    },

    async recordReminderError(id, errorMessage) {
      await orm
        .update(demoBookings)
        .set({ reminder_error: String(errorMessage || 'Unknown email error').slice(0, 1000), updated_at: new Date() })
        .where(eq(demoBookings.id, id));
    },
  };
}
