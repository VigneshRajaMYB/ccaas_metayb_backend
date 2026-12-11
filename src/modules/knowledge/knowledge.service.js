import { chunkMarkdown } from './chunker.js';

function formatSource(source) {
  return {
    id: source.id,
    departmentId: source.department_id ?? null,
    createdBy: source.created_by ?? null,
    rootUrl: source.root_url,
    status: source.status,
    maxPages: source.max_pages,
    maxDepth: source.max_depth,
    pagesCrawled: source.pages_crawled,
    chunksCount: source.chunks_count,
    errorMessage: source.error_message ?? null,
    createdAt: source.created_at.toISOString(),
    updatedAt: source.updated_at.toISOString(),
  };
}

/**
 * Create the knowledge ingestion, vector search, and RAG answer service.
 */
export function createKnowledgeService({ repo, getClients }) {
  return {
    async crawlAndEmbed({ url, departmentId, createdBy, maxPages = 50, maxDepth = 2, allowPatterns }) {
      // Department is optional (e.g. product crawls); validate it only when given.
      if (departmentId != null && !(await repo.departmentExists(departmentId))) {
        throw Object.assign(new Error(`Department ${departmentId} does not exist or is inactive`), {
          statusCode: 404,
        });
      }

      const source = await repo.upsertProcessingSource({
        departmentId,
        createdBy,
        rootUrl: url,
        maxPages,
        maxDepth,
      });

      try {
        const { geekflare, embeddings } = getClients();
        const pages = await geekflare.crawlSite({ url, maxPages, maxDepth, allowPatterns });

        const rawChunks = pages.flatMap((page) =>
          chunkMarkdown({
            content: page.content,
            pageUrl: page.url,
            pageTitle: page.title,
          }),
        );

        const vectors = rawChunks.length
          ? await embeddings.embedTexts(rawChunks.map((chunk) => chunk.content))
          : [];

        const chunksWithVectors = rawChunks.map((chunk, idx) => ({
          ...chunk,
          embedding: vectors[idx],
        }));

        const completed = await repo.replaceSourceChunks({
          sourceId: source.id,
          departmentId,
          pagesCrawled: pages.length,
          chunks: chunksWithVectors,
          pages,
        });

        return formatSource(completed);
      } catch (error) {
        await repo.markSourceFailed(source.id, error.message || 'Crawl failed');
        // Let callers (e.g. products) link the failed source so it can be retried.
        if (error && typeof error === 'object') error.sourceId = source.id;
        throw error;
      }
    },

    async listSources({ departmentId } = {}) {
      const rows = await repo.listSources({ departmentId });
      return rows.map(formatSource);
    },

    async getSource(id) {
      const source = await repo.getSourceById(id);
      if (!source) {
        throw Object.assign(new Error('Knowledge source not found'), { statusCode: 404 });
      }
      return formatSource(source);
    },

    async getSourcePages(id) {
      const source = await this.getSource(id);

      // Each page's full content, saved by crawls run after the knowledge_pages table was added.
      const stored = await repo.listSourcePages(id);
      if (stored.length) {
        return {
          source,
          pages: stored.map((page) => ({ url: page.url, title: page.title ?? null, content: page.content })),
        };
      }

      // Older crawls only have chunks: join them per page (headings may repeat until re-crawled).
      const chunks = await repo.listSourceChunks(id);
      const pages = new Map();
      for (const chunk of chunks) {
        let page = pages.get(chunk.pageUrl);
        if (!page) {
          page = { url: chunk.pageUrl, title: chunk.pageTitle ?? null, parts: [] };
          pages.set(chunk.pageUrl, page);
        }
        page.title ??= chunk.pageTitle ?? null;
        page.parts.push(chunk.content);
      }

      return {
        source,
        pages: [...pages.values()].map(({ parts, ...page }) => ({ ...page, content: parts.join('\n\n') })),
      };
    },

    async deleteSource(id) {
      const deleted = await repo.deleteSourceById(id);
      if (!deleted) {
        throw Object.assign(new Error('Knowledge source not found'), { statusCode: 404 });
      }
    },

    async search({ query, departmentId, sourceId, topK = 5 }) {
      const { embeddings } = getClients();
      const queryEmbedding = await embeddings.embedQuery(query);
      return repo.searchSimilarChunks({
        queryEmbedding,
        departmentId,
        sourceId,
        limit: topK,
      });
    },

    async ask({ question, departmentId, sourceId, topK = 5, systemPrompt }) {
      const { embeddings, groq } = getClients();
      const queryEmbedding = await embeddings.embedQuery(question);
      const chunks = await repo.searchSimilarChunks({
        queryEmbedding,
        departmentId,
        sourceId,
        limit: topK,
      });

      const { answer, model } = await groq.generateRagAnswer({
        question,
        chunks,
        ...(systemPrompt ? { systemPrompt } : {}),
      });
      const citations = Array.from(new Set(chunks.map((chunk) => chunk.pageUrl)));

      return {
        answer,
        model,
        citations,
        matches: chunks,
      };
    },
  };
}
