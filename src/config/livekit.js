import "./env.js";
import { z } from "zod";

const livekitEnv = z.object({
  LIVEKIT_URL: z
    .string()
    .regex(/^wss?:\/\//, "LIVEKIT_URL must start with ws:// or wss://"),
  LIVEKIT_API_KEY: z.string().min(1),
  LIVEKIT_API_SECRET: z.string().min(1),
  MAX_LIVE_DEMOS: z.coerce.number().int().positive().default(3),
  LIVE_AGENT_NAME: z.string().min(1).default("metamate-demo"),
});

/**
 * LiveKit Cloud settings. `httpUrl` is used by the server API clients.
 */
export function readLiveKitConfig() {
  const config = livekitEnv.parse(process.env);
  return {
    wsUrl: config.LIVEKIT_URL,
    httpUrl: config.LIVEKIT_URL.replace(/^ws/, "http"),
    apiKey: config.LIVEKIT_API_KEY,
    apiSecret: config.LIVEKIT_API_SECRET,
    maxLiveDemos: config.MAX_LIVE_DEMOS,
    agentName: config.LIVE_AGENT_NAME,
  };
}

const agentEnv = z.object({
  LIVE_AGENT_NAME: z.string().min(1).default("metamate-demo"),
  AGENT_STT: z.string().min(1).default("deepgram/nova-3"),
  AGENT_LLM: z.string().min(1).default("openai/gpt-4.1-mini"),
  // "<model>:<voice id>". Default: Skylar, a warm, friendly young female voice.
  // Other female voices: Katie f786b574-daa5-4673-aa0c-cbe3e8534c02,
  // Jacqueline 9626c31c-bec5-4cca-baa8-f8ba9e84c8bc, Lauren a33f7a4c-100f-41cf-a1fd-5822e8fc253f,
  // Michelle d7bf7d75-64b7-4c1e-86c0-79d647366587, Julia (British) 273f9ef7-9fc2-4def-88bb-ab108c6249ca,
  // Ella (Australian) 2a12b36c-7f9b-4c3a-9f7a-72731b15323a.
  AGENT_TTS: z
    .string()
    .min(1)
    .default("cartesia/sonic-3:db6b0ed5-d5d3-463d-ae85-518a07d3c2b4"),
  AGENT_MAX_CALL_MINUTES: z.coerce.number().int().min(5).max(120).default(30),
  AGENT_SCREEN_SHARE: z.enum(["true", "false"]).default("true"),
  EMBEDDING_MODEL: z.string().min(1).default("Xenova/bge-small-en-v1.5"),
});

/**
 * Settings for the voice agent worker. Models are LiveKit Inference strings,
 * billed through the LiveKit Cloud project (no separate provider keys).
 */
export function readAgentConfig() {
  const config = agentEnv.parse(process.env);
  return {
    agentName: config.LIVE_AGENT_NAME,
    stt: config.AGENT_STT,
    llm: config.AGENT_LLM,
    tts: config.AGENT_TTS,
    maxCallMinutes: config.AGENT_MAX_CALL_MINUTES,
    screenShare: config.AGENT_SCREEN_SHARE === "true",
    embeddingModel: config.EMBEDDING_MODEL,
  };
}
