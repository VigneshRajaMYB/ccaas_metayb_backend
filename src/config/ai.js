import './env.js';
import { z } from 'zod';

const knowledgeEnv = z.object({
  GEEKFLARE_API_KEY: z.string().min(1),
  GEEKFLARE_BASE_URL: z.string().url().default('https://api.geekflare.com'),
  GROQ_API_KEY: z.string().min(1),
  GROQ_MODEL: z.string().min(1).default('openai/gpt-oss-20b'),
  EMBEDDING_MODEL: z.string().min(1).default('Xenova/bge-small-en-v1.5'),
});

/**
 * Validate and return configuration for Geekflare, Groq, and local embeddings.
 */
export function readKnowledgeConfig() {
  const config = knowledgeEnv.parse(process.env);
  return {
    geekflareApiKey: config.GEEKFLARE_API_KEY,
    geekflareBaseUrl: config.GEEKFLARE_BASE_URL.replace(/\/+$/, ''),
    groqApiKey: config.GROQ_API_KEY,
    groqModel: config.GROQ_MODEL,
    embeddingModel: config.EMBEDDING_MODEL,
  };
}
