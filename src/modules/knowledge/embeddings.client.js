async function defaultPipelineFactory(model) {
  const { pipeline } = await import('@huggingface/transformers');
  return pipeline('feature-extraction', model);
}

/**
 * Create a local embedding generator backed by `@huggingface/transformers`.
 */
export function createEmbeddingsClient({
  model = 'Xenova/bge-small-en-v1.5',
  pipelineFactory = defaultPipelineFactory,
} = {}) {
  let extractorPromise = null;

  async function getExtractor() {
    if (!extractorPromise) {
      extractorPromise = pipelineFactory(model).catch((error) => {
        extractorPromise = null;
        throw error;
      });
    }
    return extractorPromise;
  }

  async function embedSingle(text) {
    const extractor = await getExtractor();
    const output = await extractor(text, { pooling: 'mean', normalize: true });
    return Array.from(output.data);
  }

  return {
    /**
     * Generate normalized embedding vectors for a list of text chunks.
     */
    async embedTexts(texts) {
      const vectors = [];
      for (const text of texts) {
        vectors.push(await embedSingle(text));
      }
      return vectors;
    },

    /**
     * Generate a normalized embedding vector for a single search query.
     */
    async embedQuery(text) {
      return embedSingle(text);
    },
  };
}
