const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_TIMEOUT_MS = 60_000;

const DEFAULT_SYSTEM_PROMPT = [
  'You are a helpful CCaaS customer support and product demo assistant.',
  'Answer the customer question using ONLY the provided knowledge base context.',
  'If the context does not contain the answer, say clearly that you do not have enough information.',
  'Include source URLs when referencing specific details.',
].join(' ');

function buildContextPrompt(chunks) {
  if (!chunks.length) return 'No matching knowledge base context was found.';
  return chunks
    .map((chunk, idx) => `[${idx + 1}] Source: ${chunk.pageUrl}\n${chunk.content}`)
    .join('\n\n---\n\n');
}

/**
 * Create a Groq chat completions client for grounded RAG responses.
 */
export function createGroqClient({
  apiKey,
  model = 'openai/gpt-oss-20b',
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  return {
    /**
     * Generate a grounded answer from retrieved knowledge chunks.
     */
    async generateRagAnswer({ question, chunks, systemPrompt = DEFAULT_SYSTEM_PROMPT }) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      const context = buildContextPrompt(chunks);
      let response;
      try {
        response = await fetchImpl(GROQ_CHAT_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            temperature: 0.2,
            messages: [
              { role: 'system', content: systemPrompt },
              {
                role: 'user',
                content: `Context:\n${context}\n\nCustomer Question: ${question}`,
              },
            ],
          }),
          signal: controller.signal,
        });
      } catch (error) {
        throw Object.assign(new Error(`Groq API request failed: ${error.message}`), {
          statusCode: 502,
        });
      } finally {
        clearTimeout(timer);
      }

      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        const detail = payload?.error?.message || `HTTP ${response.status}`;
        throw Object.assign(new Error(`Groq API error: ${detail}`), {
          statusCode: 502,
        });
      }

      const answer = payload?.choices?.[0]?.message?.content?.trim() || '';
      return {
        answer,
        model: payload?.model || model,
        usage: payload?.usage ?? null,
      };
    },
  };
}
