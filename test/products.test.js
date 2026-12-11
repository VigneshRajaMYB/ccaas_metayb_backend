import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoLinkCipher, createTextCipher } from '../src/modules/demo/demo-link.js';
import { createProductSchema, updateProductSchema } from '../src/modules/products/products.schema.js';
import { createProductsService } from '../src/modules/products/products.service.js';

const SOURCE_ID = '11111111-1111-4111-8111-111111111111';
const demoLink = createDemoLinkCipher('test-demo-link-secret-at-least-32-chars');
const demoAuthCipher = createTextCipher('test-demo-link-secret-at-least-32-chars', 'metamate-demo-auth');

function createFakeRepo() {
  const rows = new Map();
  const sources = new Map();
  let seq = 0;

  return {
    rows,
    sources,
    async listProducts() {
      return [...rows.values()].map((row) => this.withSource(row));
    },
    withSource(row) {
      const source = sources.get(row.knowledge_source_id);
      return {
        ...row,
        source_id: source?.id ?? null,
        source_status: source?.status ?? null,
        source_pages_crawled: source?.pagesCrawled ?? null,
        source_chunks_count: source?.chunksCount ?? null,
        source_error_message: source?.errorMessage ?? null,
        source_updated_at: source ? new Date() : null,
      };
    },
    async getProductById(id) {
      const row = rows.get(id);
      return row ? this.withSource(row) : null;
    },
    async nameExists(name, excludeId) {
      return [...rows.values()].some(
        (row) => row.id !== excludeId && row.name.toLowerCase() === name.toLowerCase(),
      );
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
      seq += 1;
      const id = `00000000-0000-4000-8000-00000000000${seq}`;
      rows.set(id, {
        id,
        name,
        description: description ?? null,
        website_url: websiteUrl,
        demo_auth_required: demoAuthRequired,
        demo_login_url: demoLoginUrl,
        demo_auth_email: demoAuthEmail,
        demo_auth_password_encrypted: demoAuthPasswordEncrypted,
        created_by: createdBy ?? null,
        knowledge_source_id: null,
        created_at: new Date(),
        updated_at: new Date(),
      });
      return { id };
    },
    async updateProduct(id, fields) {
      const row = rows.get(id);
      if (!row) return false;
      if (fields.name !== undefined) row.name = fields.name;
      if (fields.description !== undefined) row.description = fields.description || null;
      if (fields.websiteUrl !== undefined) row.website_url = fields.websiteUrl;
      if (fields.demoAuthRequired !== undefined) row.demo_auth_required = fields.demoAuthRequired;
      if (fields.demoLoginUrl !== undefined) row.demo_login_url = fields.demoLoginUrl;
      if (fields.demoAuthEmail !== undefined) row.demo_auth_email = fields.demoAuthEmail;
      if (fields.demoAuthPasswordEncrypted !== undefined) {
        row.demo_auth_password_encrypted = fields.demoAuthPasswordEncrypted;
      }
      row.updated_at = new Date();
      return true;
    },
    async setKnowledgeSource(productId, sourceId) {
      rows.get(productId).knowledge_source_id = sourceId;
    },
    async deleteProduct(id) {
      return rows.delete(id);
    },
  };
}

test('create crawls the website and links the completed source', async () => {
  const repo = createFakeRepo();
  let crawlArgs;
  const knowledge = {
    async crawlAndEmbed(args) {
      crawlArgs = args;
      repo.sources.set(SOURCE_ID, { id: SOURCE_ID, status: 'completed', pagesCrawled: 3, chunksCount: 12 });
      return { id: SOURCE_ID };
    },
  };
  const service = createProductsService({ repo, knowledge, demoLink });

  const product = await service.create({
    name: 'MetaMate',
    websiteUrl: 'https://example.com',
    maxPages: 10,
    maxDepth: 1,
    createdBy: null,
  });

  assert.equal(crawlArgs.url, 'https://example.com');
  assert.equal(crawlArgs.departmentId, undefined);
  assert.equal(product.crawl.sourceId, SOURCE_ID);
  assert.equal(product.crawl.status, 'completed');
  assert.equal(product.crawl.chunksCount, 12);
  assert.equal(demoLink.decryptId(product.demoToken), product.id);
});

test('create keeps the product and links the failed source when the crawl fails', async () => {
  const repo = createFakeRepo();
  const knowledge = {
    async crawlAndEmbed() {
      repo.sources.set(SOURCE_ID, {
        id: SOURCE_ID,
        status: 'failed',
        pagesCrawled: 0,
        chunksCount: 0,
        errorMessage: 'Geekflare timeout',
      });
      throw Object.assign(new Error('Geekflare timeout'), { statusCode: 502, sourceId: SOURCE_ID });
    },
  };
  const service = createProductsService({ repo, knowledge, demoLink });

  const product = await service.create({ name: 'Broken', websiteUrl: 'https://broken.example.com' });

  assert.equal(product.name, 'Broken');
  assert.equal(product.crawl.status, 'failed');
  assert.equal(product.crawl.errorMessage, 'Geekflare timeout');
  assert.equal(repo.rows.size, 1);
});

test('create rejects a duplicate name (case-insensitive) with 409', async () => {
  const repo = createFakeRepo();
  const knowledge = { async crawlAndEmbed() { return { id: SOURCE_ID }; } };
  const service = createProductsService({ repo, knowledge, demoLink });

  await service.create({ name: 'MetaMate', websiteUrl: 'https://example.com' });
  await assert.rejects(
    service.create({ name: 'metamate', websiteUrl: 'https://other.example.com' }),
    (error) => error.statusCode === 409,
  );
});

test('get and remove throw 404 for unknown products', async () => {
  const service = createProductsService({ repo: createFakeRepo(), knowledge: {}, demoLink });
  const id = '99999999-9999-4999-8999-999999999999';
  await assert.rejects(service.get(id), (error) => error.statusCode === 404);
  await assert.rejects(service.remove(id), (error) => error.statusCode === 404);
});

test('createProductSchema only accepts http(s) URLs and applies crawl defaults', () => {
  const parsed = createProductSchema.parse({ name: ' Demo ', websiteUrl: 'https://example.com' });
  assert.equal(parsed.name, 'Demo');
  assert.equal(parsed.maxPages, 50);
  assert.equal(parsed.maxDepth, 2);
  assert.equal(createProductSchema.safeParse({ name: 'x', websiteUrl: 'ftp://example.com' }).success, false);
  assert.equal(updateProductSchema.safeParse({}).success, false);
});

test('create and update encrypt demoAuth password at rest and never expose it', async () => {
  const repo = createFakeRepo();
  const knowledge = {
    async crawlAndEmbed() {
      repo.sources.set(SOURCE_ID, { id: SOURCE_ID, status: 'completed', pagesCrawled: 1, chunksCount: 2 });
      return { id: SOURCE_ID };
    },
  };
  const service = createProductsService({ repo, knowledge, demoLink, demoAuthCipher });

  const product = await service.create({
    name: 'AuthApp',
    websiteUrl: 'https://app.example.com',
    demoAuth: {
      requiresAuth: true,
      loginUrl: 'https://app.example.com/login',
      email: 'demo@example.com',
      password: 'SecretDemoPassword!',
    },
  });

  assert.equal(product.demoAuth.requiresAuth, true);
  assert.equal(product.demoAuth.email, 'demo@example.com');
  assert.equal(product.demoAuth.hasPassword, true);
  assert.equal('password' in product.demoAuth, false);

  const stored = repo.rows.get(product.id);
  assert.notEqual(stored.demo_auth_password_encrypted, 'SecretDemoPassword!');
  assert.equal(demoAuthCipher.decryptText(stored.demo_auth_password_encrypted), 'SecretDemoPassword!');

  // Updating description keeps the existing encrypted password when password is omitted.
  const updated = await service.update(product.id, {
    description: 'Updated description',
    demoAuth: {
      requiresAuth: true,
      loginUrl: 'https://app.example.com/login',
      email: 'demo2@example.com',
    },
  });
  assert.equal(updated.demoAuth.email, 'demo2@example.com');
  assert.equal(updated.demoAuth.hasPassword, true);
  assert.equal(demoAuthCipher.decryptText(repo.rows.get(product.id).demo_auth_password_encrypted), 'SecretDemoPassword!');

  // Disabling demo auth clears credentials.
  const cleared = await service.update(product.id, {
    demoAuth: { requiresAuth: false },
  });
  assert.equal(cleared.demoAuth.requiresAuth, false);
  assert.equal(cleared.demoAuth.hasPassword, false);
  assert.equal(cleared.demoAuth.email, null);
});
