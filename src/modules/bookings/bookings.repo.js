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
  };
}
