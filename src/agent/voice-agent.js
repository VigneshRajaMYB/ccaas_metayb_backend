import '../config/env.js';
import { fileURLToPath } from 'node:url';
import { cli, defineAgent, ServerOptions, voice } from '@livekit/agents';
import * as openai from '@livekit/agents-plugin-openai';
import * as silero from '@livekit/agents-plugin-silero';
import { VOICE_AGENT_NAME } from '../config/livekit.js';

export default defineAgent({
  prewarm: async (proc) => {
    proc.userData.vad = await silero.VAD.load();
  },

  entry: async (ctx) => {
    const agent = new voice.Agent({
      instructions:
        'You are a helpful voice assistant. Keep responses short and conversational, ' +
        'since they will be spoken aloud.',
    });

    const session = new voice.AgentSession({
      stt: new openai.STT({ useRealtime: false, model: 'whisper-1' }),
      llm: new openai.LLM({ model: process.env.OPENAI_MODEL || 'gpt-4.1-mini' }),
      tts: new openai.TTS({ voice: 'alloy' }),
      vad: ctx.proc.userData.vad,
    });

    await ctx.connect();
    await session.start({ agent, room: ctx.room });
    await session.generateReply({ instructions: 'Greet the user and ask how you can help.' });
  },
});

cli.runApp(new ServerOptions({ agent: fileURLToPath(import.meta.url), agentName: VOICE_AGENT_NAME }));
