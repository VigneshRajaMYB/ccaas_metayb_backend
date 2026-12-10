import './env.js';
import { z } from 'zod';

const livekitEnv = z.object({
  LIVEKIT_URL: z.string().min(1),
  LIVEKIT_API_KEY: z.string().min(1),
  LIVEKIT_API_SECRET: z.string().min(1),
});

export const VOICE_AGENT_NAME = 'voice-assistant';

export function readLivekitConfig() {
  const config = livekitEnv.parse(process.env);
  return {
    url: config.LIVEKIT_URL,
    apiKey: config.LIVEKIT_API_KEY,
    apiSecret: config.LIVEKIT_API_SECRET,
  };
}
