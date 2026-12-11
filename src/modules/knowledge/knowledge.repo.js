import { randomUUID } from 'node:crypto';
import { and, asc, cosineDistance, desc, eq, isNull, sql } from 'drizzle-orm';
import {
  createOrm,
  departmentMaster,
  knowledgeChunks,
  knowledgePages,
  knowledgeSources,
} from '../../db/index.js';

const CHUNK_INSERT_BATCH_SIZE = 100;

/**
 * Create a Drizzle repository for knowledge sources and pgvector chunks.
 */
export function createKnowledgeRepo(db) {
  const orm = createOrm(db);

  return {
    async departmentExists(departmentId) {
      const [dept] = await orm
        .select({ id: departmentMaster.id })
        .from(departmentMaster)
        .where(and(eq(departmentMaster.id, departmentId), eq(departmentMaster.active, true)))
        .limit(1);
      return Boolean(dept);
    },

    async upsertProcessingSource({ departmentId, createdBy, rootUrl, maxPages, maxDepth }) {
      const [existing] = await orm
        .select()
        .from(knowledgeSources)
        .where(
          and(
            departmentId == null
              ? isNull(knowledgeSources.department_id)
              : eq(knowledgeSources.department_id, departmentId),
            eq(knowledgeSources.root_url, rootUrl),
          ),
        )
        .limit(1);

      const now = new Date();
      if (existing) {
        const [updated] = await orm
          .update(knowledgeSources)
          .set({
            created_by: createdBy ?? existing.created_by,
            status: 'processing',
            max_pages: maxPages,
            max_depth: maxDepth,
            error_message: null,
            updated_at: now,
          })
          .where(eq(knowledgeSources.id, existing.id))
          .returning();
        return updated;
      }

      const [created] = await orm
        .insert(knowledgeSources)
        .values({
          id: randomUUID(),
          department_id: departmentId ?? null,
          created_by: createdBy ?? null,
          root_url: rootUrl,
          status: 'processing',
          max_pages: maxPages,
          max_depth: maxDepth,
          created_at: now,
          updated_at: now,
        })
        .returning();
      return created;
    },

    async markSourceFailed(sourceId, errorMessage) {
      const [updated] = await orm
        .update(knowledgeSources)
        .set({
          status: 'failed',
          error_message: String(errorMessage).slice(0, 2000),
          updated_at: new Date(),
        })
        .where(eq(knowledgeSources.id, sourceId))
        .returning();
      return updated;
    },

    async replaceSourceChunks({ sourceId, departmentId, pagesCrawled, chunks, pages = [] }) {
      return orm.transaction(async (tx) => {
        await tx.delete(knowledgeChunks).where(eq(knowledgeChunks.source_id, sourceId));
        await tx.delete(knowledgePages).where(eq(knowledgePages.source_id, sourceId));

        // Keep each page's full content (deduplicated by URL) for the website preview.
        const uniquePages = [...new Map(pages.map((page) => [page.url, page])).values()];
        for (let i = 0; i < uniquePages.length; i += CHUNK_INSERT_BATCH_SIZE) {
          await tx.insert(knowledgePages).values(
            uniquePages.slice(i, i + CHUNK_INSERT_BATCH_SIZE).map((page) => ({
              id: randomUUID(),
              source_id: sourceId,
              url: page.url,
              title: page.title ?? null,
              content: page.content,
              depth: Number.isInteger(page.depth) ? page.depth : 0,
            })),
          );
        }

        for (let i = 0; i < chunks.length; i += CHUNK_INSERT_BATCH_SIZE) {
          const batch = chunks.slice(i, i + CHUNK_INSERT_BATCH_SIZE).map((chunk) => ({
            id: randomUUID(),
            source_id: sourceId,
            department_id: departmentId ?? null,
            page_url: chunk.pageUrl,
            page_title: chunk.pageTitle ?? null,
            chunk_index: chunk.chunkIndex,
            content: chunk.content,
            token_estimate: chunk.tokenEstimate,
            embedding: chunk.embedding,
          }));
          await tx.insert(knowledgeChunks).values(batch);
        }

        const [updatedSource] = await tx
          .update(knowledgeSources)
          .set({
            status: 'completed',
            pages_crawled: pagesCrawled,
            chunks_count: chunks.length,
            error_message: null,
            updated_at: new Date(),
          })
          .where(eq(knowledgeSources.id, sourceId))
          .returning();

        return updatedSource;
      });
    },

    async listSources({ departmentId } = {}) {
      const query = orm.select().from(knowledgeSources);
      if (departmentId !== undefined) {
        return query
          .where(eq(knowledgeSources.department_id, departmentId))
          .orderBy(desc(knowledgeSources.updated_at));
      }
      return query.orderBy(desc(knowledgeSources.updated_at));
    },

    async getSourceById(id) {
      const [source] = await orm
        .select()
        .from(knowledgeSources)
        .where(eq(knowledgeSources.id, id))
        .limit(1);
      return source ?? null;
    },

    async listSourcePages(sourceId) {
      return orm
        .select({
          url: knowledgePages.url,
          title: knowledgePages.title,
          content: knowledgePages.content,
          depth: knowledgePages.depth,
        })
        .from(knowledgePages)
        .where(eq(knowledgePages.source_id, sourceId))
        .orderBy(asc(knowledgePages.depth), asc(knowledgePages.url));
    },

    async listSourceChunks(sourceId) {
      return orm
        .select({
          pageUrl: knowledgeChunks.page_url,
          pageTitle: knowledgeChunks.page_title,
          chunkIndex: knowledgeChunks.chunk_index,
          content: knowledgeChunks.content,
        })
        .from(knowledgeChunks)
        .where(eq(knowledgeChunks.source_id, sourceId))
        .orderBy(asc(knowledgeChunks.page_url), asc(knowledgeChunks.chunk_index));
    },

    async deleteSourceById(id) {
      const deleted = await orm
        .delete(knowledgeSources)
        .where(eq(knowledgeSources.id, id))
        .returning({ id: knowledgeSources.id });
      return deleted.length > 0;
    },

    async searchSimilarChunks({ queryEmbedding, departmentId, sourceId, limit = 5 }) {
      const distance = cosineDistance(knowledgeChunks.embedding, queryEmbedding);
      const similarity = sql`1 - (${distance})`;

      const conditions = [];
      if (departmentId !== undefined) {
        conditions.push(eq(knowledgeChunks.department_id, departmentId));
      }
      if (sourceId !== undefined) {
        conditions.push(eq(knowledgeChunks.source_id, sourceId));
      }

      const baseQuery = orm
        .select({
          id: knowledgeChunks.id,
          sourceId: knowledgeChunks.source_id,
          departmentId: knowledgeChunks.department_id,
          pageUrl: knowledgeChunks.page_url,
          pageTitle: knowledgeChunks.page_title,
          chunkIndex: knowledgeChunks.chunk_index,
          content: knowledgeChunks.content,
          tokenEstimate: knowledgeChunks.token_estimate,
          similarity,
        })
        .from(knowledgeChunks);

      const filteredQuery = conditions.length ? baseQuery.where(and(...conditions)) : baseQuery;
      const rows = await filteredQuery.orderBy(asc(distance)).limit(limit);

      return rows.map((row) => ({
        ...row,
        similarity: Number(row.similarity),
      }));
    },
  };
}
