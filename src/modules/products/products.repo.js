import { randomUUID } from 'node:crypto';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { createOrm, knowledgeSources, products } from '../../db/index.js';

const productColumns = {
  id: products.id,
  name: products.name,
  description: products.description,
  website_url: products.website_url,
  demo_auth_required: products.demo_auth_required,
  demo_login_url: products.demo_login_url,
  demo_auth_email: products.demo_auth_email,
  demo_auth_password_encrypted: products.demo_auth_password_encrypted,
  created_by: products.created_by,
  created_at: products.created_at,
  updated_at: products.updated_at,
  source_id: knowledgeSources.id,
  source_status: knowledgeSources.status,
  source_pages_crawled: knowledgeSources.pages_crawled,
  source_chunks_count: knowledgeSources.chunks_count,
  source_error_message: knowledgeSources.error_message,
  source_updated_at: knowledgeSources.updated_at,
};

/**
 * Create a Drizzle repository for products, joined with their crawl source.
 */
export function createProductsRepo(db) {
  const orm = createOrm(db);

  const selectWithSource = () =>
    orm
      .select(productColumns)
      .from(products)
      .leftJoin(knowledgeSources, eq(knowledgeSources.id, products.knowledge_source_id));

  return {
    async listProducts() {
      return selectWithSource().orderBy(desc(products.created_at));
    },

    async getProductById(id) {
      const [row] = await selectWithSource().where(eq(products.id, id)).limit(1);
      return row ?? null;
    },

    async nameExists(name, excludeId) {
      const condition = excludeId
        ? and(sql`lower(${products.name}) = lower(${name})`, ne(products.id, excludeId))
        : sql`lower(${products.name}) = lower(${name})`;
      const [row] = await orm
        .select({ id: products.id })
        .from(products)
        .where(condition)
        .limit(1);
      return Boolean(row);
    },

    async createProduct({
      name,
      description,
      websiteUrl,
      createdBy,
      demoAuthRequired = false,
      demoLoginUrl = null,
      demoAuthEmail = null,
      demoAuthPasswordEncrypted = null,
    }) {
      const now = new Date();
      const [row] = await orm
        .insert(products)
        .values({
          id: randomUUID(),
          name,
          description: description || null,
          website_url: websiteUrl,
          demo_auth_required: demoAuthRequired,
          demo_login_url: demoLoginUrl,
          demo_auth_email: demoAuthEmail,
          demo_auth_password_encrypted: demoAuthPasswordEncrypted,
          created_by: createdBy ?? null,
          created_at: now,
          updated_at: now,
        })
        .returning({ id: products.id });
      return row;
    },

    async updateProduct(id, fields) {
      const updates = { updated_at: new Date() };
      if (fields.name !== undefined) updates.name = fields.name;
      if (fields.description !== undefined) updates.description = fields.description || null;
      if (fields.websiteUrl !== undefined) updates.website_url = fields.websiteUrl;
      if (fields.demoAuthRequired !== undefined) updates.demo_auth_required = fields.demoAuthRequired;
      if (fields.demoLoginUrl !== undefined) updates.demo_login_url = fields.demoLoginUrl;
      if (fields.demoAuthEmail !== undefined) updates.demo_auth_email = fields.demoAuthEmail;
      if (fields.demoAuthPasswordEncrypted !== undefined) {
        updates.demo_auth_password_encrypted = fields.demoAuthPasswordEncrypted;
      }

      const updated = await orm
        .update(products)
        .set(updates)
        .where(eq(products.id, id))
        .returning({ id: products.id });
      return updated.length > 0;
    },

    async setKnowledgeSource(productId, sourceId) {
      await orm
        .update(products)
        .set({ knowledge_source_id: sourceId, updated_at: new Date() })
        .where(eq(products.id, productId));
    },

    async deleteProduct(id) {
      const deleted = await orm
        .delete(products)
        .where(eq(products.id, id))
        .returning({ id: products.id });
      return deleted.length > 0;
    },
  };
}
