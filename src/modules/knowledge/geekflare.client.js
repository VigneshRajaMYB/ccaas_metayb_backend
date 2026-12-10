const DEFAULT_TIMEOUT_MS = 120_000;

function extractTitleFromMarkdown(markdown) {
  if (!markdown) return null;
  const match = markdown.match(/^#\s+(.+)$/m);
  return match ? match[1].trim().slice(0, 500) : null;
}

function isPageSuccess(page) {
  if (page.httpStatusCode !== undefined) {
    return page.httpStatusCode >= 200 && page.httpStatusCode < 400;
  }
  if (typeof page.status === 'string') {
    return page.status === 'completed';
  }
  if (typeof page.status === 'number') {
    return page.status >= 200 && page.status < 400;
  }
  return true;
}

function normalizePages(payload) {
  const rawPages = Array.isArray(payload?.data?.pages)
    ? payload.data.pages
    : Array.isArray(payload?.pages)
      ? payload.pages
      : Array.isArray(payload?.data)
        ? payload.data
        : [];

  return rawPages
    .filter((page) => page && typeof page.content === 'string' && page.content.trim().length > 0)
    .filter(isPageSuccess)
    .map((page) => ({
      url: String(page.url || ''),
      title: page.title ? String(page.title).slice(0, 500) : extractTitleFromMarkdown(page.content),
      content: page.content.trim(),
      depth: Number.isInteger(page.depth) ? page.depth : 0,
      status: Number.isInteger(page.httpStatusCode)
        ? page.httpStatusCode
        : Number.isInteger(page.status)
          ? page.status
          : 200,
    }))
    .filter((page) => page.url.length > 0);
}

/**
 * Create a client for the Geekflare Web Crawler API.
 */
export function createGeekflareClient({
  apiKey,
  baseUrl = 'https://api.geekflare.com',
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  const cleanBaseUrl = baseUrl.replace(/\/+$/, '');

  return {
    /**
     * Synchronously crawl a website starting at `url` and return Markdown pages.
     */
    async crawlSite({ url, maxPages = 50, maxDepth = 2, allowPatterns }) {
      const body = {
        url,
        maxPages,
        maxDepth,
        format: 'markdown',
        ...(allowPatterns?.length ? { allowPatterns } : {}),
      };

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      let response;
      try {
        response = await fetchImpl(`${cleanBaseUrl}/crawl/sync`, {
          method: 'POST',
          headers: {
            'x-api-key': apiKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (error) {
        throw Object.assign(new Error(`Geekflare crawl request failed: ${error.message}`), {
          statusCode: 502,
        });
      } finally {
        clearTimeout(timer);
      }

      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        const detail = payload?.message || payload?.error || `HTTP ${response.status}`;
        throw Object.assign(new Error(`Geekflare crawler error: ${detail}`), {
          statusCode: 502,
        });
      }

      return normalizePages(payload);
    },
  };
}
