const PG_UNIQUE_VIOLATION = '23505';

function formatProduct(row, demoLink) {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? null,
    websiteUrl: row.website_url,
    demoAuth: {
      requiresAuth: Boolean(row.demo_auth_required),
      loginUrl: row.demo_login_url ?? null,
      email: row.demo_auth_email ?? null,
      hasPassword: Boolean(row.demo_auth_password_encrypted),
    },
    createdBy: row.created_by ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    crawl: row.source_id
      ? {
          sourceId: row.source_id,
          status: row.source_status,
          pagesCrawled: row.source_pages_crawled,
          chunksCount: row.source_chunks_count,
          errorMessage: row.source_error_message ?? null,
          updatedAt: row.source_updated_at.toISOString(),
        }
      : null,
    demoToken: demoLink.encryptId(row.id),
  };
}

function duplicateNameError(name) {
  return Object.assign(new Error(`A product named "${name}" already exists`), { statusCode: 409 });
}

function notFoundError() {
  return Object.assign(new Error('Product not found'), { statusCode: 404 });
}

function badRequestError(message) {
  return Object.assign(new Error(message), { statusCode: 400 });
}

function resolveDemoAuthFields(demoAuth, { existingRow = null, demoAuthCipher } = {}) {
  if (!demoAuth) return {};
  if (!demoAuth.requiresAuth) {
    return {
      demoAuthRequired: false,
      demoLoginUrl: null,
      demoAuthEmail: null,
      demoAuthPasswordEncrypted: null,
    };
  }

  const email = demoAuth.email?.trim() || existingRow?.demo_auth_email || null;
  if (!email) {
    throw badRequestError('Test email or username is required when demo authentication is enabled');
  }

  let encryptedPassword = existingRow?.demo_auth_password_encrypted ?? null;
  if (demoAuth.password) {
    if (!demoAuthCipher) {
      throw new Error('demoAuthCipher is required to store encrypted demo credentials');
    }
    encryptedPassword = demoAuthCipher.encryptText(demoAuth.password);
  }
  if (!encryptedPassword) {
    throw badRequestError('Test password is required when demo authentication is enabled');
  }

  const loginUrl =
    demoAuth.loginUrl !== undefined
      ? demoAuth.loginUrl || null
      : (existingRow?.demo_login_url ?? null);

  return {
    demoAuthRequired: true,
    demoLoginUrl: loginUrl,
    demoAuthEmail: email,
    demoAuthPasswordEncrypted: encryptedPassword,
  };
}

/**
 * Create the products service. Creating or re-crawling a product crawls its
 * website through the knowledge service and links the resulting source.
 */
export function createProductsService({ repo, knowledge, demoLink, demoAuthCipher, logger }) {
  async function crawlAndLink(productId, { url, createdBy, maxPages, maxDepth }) {
    try {
      const source = await knowledge.crawlAndEmbed({ url, createdBy, maxPages, maxDepth });
      await repo.setKnowledgeSource(productId, source.id);
    } catch (error) {
      // The product is kept; link the failed source so the UI can show the error and retry.
      if (error?.sourceId) {
        await repo.setKnowledgeSource(productId, error.sourceId);
        logger?.warn({ err: error, productId }, 'Product website crawl failed');
      } else {
        throw error;
      }
    }
  }

  async function get(id) {
    const row = await repo.getProductById(id);
    if (!row) throw notFoundError();
    return formatProduct(row, demoLink);
  }

  return {
    async list() {
      const rows = await repo.listProducts();
      return rows.map((row) => formatProduct(row, demoLink));
    },

    get,

    async create({ name, description, websiteUrl, maxPages = 50, maxDepth = 2, demoAuth, createdBy }) {
      if (await repo.nameExists(name)) throw duplicateNameError(name);
      const authFields = resolveDemoAuthFields(demoAuth, { demoAuthCipher });

      let created;
      try {
        created = await repo.createProduct({
          name,
          description,
          websiteUrl,
          createdBy,
          ...authFields,
        });
      } catch (error) {
        if (error?.code === PG_UNIQUE_VIOLATION || error?.cause?.code === PG_UNIQUE_VIOLATION) {
          throw duplicateNameError(name);
        }
        throw error;
      }

      await crawlAndLink(created.id, { url: websiteUrl, createdBy, maxPages, maxDepth });
      return get(created.id);
    },

    async update(id, { name, description, websiteUrl, demoAuth }) {
      const existing = await repo.getProductById(id);
      if (!existing) throw notFoundError();

      if (name !== undefined && (await repo.nameExists(name, id))) {
        throw duplicateNameError(name);
      }

      const authFields = resolveDemoAuthFields(demoAuth, {
        existingRow: existing,
        demoAuthCipher,
      });

      try {
        await repo.updateProduct(id, {
          name,
          description,
          websiteUrl,
          ...authFields,
        });
      } catch (error) {
        if (error?.code === PG_UNIQUE_VIOLATION || error?.cause?.code === PG_UNIQUE_VIOLATION) {
          throw duplicateNameError(name);
        }
        throw error;
      }

      return get(id);
    },

    async recrawl(id, { createdBy } = {}) {
      const product = await get(id);
      await crawlAndLink(id, { url: product.websiteUrl, createdBy });
      return get(id);
    },

    async remove(id) {
      const deleted = await repo.deleteProduct(id);
      if (!deleted) throw notFoundError();
    },
  };
}
