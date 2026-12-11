/**
 * MetaMate live demo agent (LiveKit Agents worker).
 *
 *   npm run agent:dev    # local development
 *   npm run agent:start  # production
 *
 * The API dispatches this agent by name into each demo room with
 * `{ sessionId }` metadata. The agent loads the product and its crawled pages,
 * greets the visitor and finds out what they need (by voice or typed chat),
 * shares the real website on screen only when it helps, answers questions from
 * the knowledge base, and hands over to a human colleague on request.
 */
import '../config/env.js';
import { fileURLToPath } from 'node:url';
import { cli, defineAgent, llm, log, ServerOptions, voice } from '@livekit/agents';
import * as silero from '@livekit/agents-plugin-silero';
import { z } from 'zod';
import { createDbPool } from '../config/db.js';
import { readAgentConfig } from '../config/livekit.js';
import { createEmbeddingsClient } from '../modules/knowledge/embeddings.client.js';
import { createKnowledgeRepo } from '../modules/knowledge/knowledge.repo.js';
import { createKnowledgeService } from '../modules/knowledge/knowledge.service.js';
import { createLiveRepo } from '../modules/live/live.repo.js';
import { createProductsRepo } from '../modules/products/products.repo.js';
import { createSiteBrowser } from './browser-share.js';
import { buildInstructions } from './instructions.js';

const DATA_TOPIC = 'metamate';
const VISITOR_RECONNECT_GRACE_MS = 30_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const isHuman = (participant) => participant?.identity?.startsWith('human-');

// One pool and embedding model per worker process, shared by the jobs it runs.
let shared = null;
function getShared(config) {
  if (!shared) {
    const db = createDbPool();
    db.on('error', (error) => log().error({ err: error }, 'Idle database connection failed'));
    const embeddings = createEmbeddingsClient({ model: config.embeddingModel });
    shared = {
      db,
      liveRepo: createLiveRepo(db),
      productsRepo: createProductsRepo(db),
      knowledge: createKnowledgeService({ repo: createKnowledgeRepo(db), getClients: () => ({ embeddings }) }),
      embeddings,
    };
  }
  return shared;
}

export default defineAgent({
  prewarm: async (proc) => {
    proc.userData.vad = await silero.VAD.load();
    // Load the local embedding model up front so the first question isn't slow.
    await getShared(readAgentConfig()).embeddings.embedQuery('warm up').catch(() => {});
  },

  entry: async (ctx) => {
    const logger = log();
    const config = readAgentConfig();
    const { liveRepo, productsRepo, knowledge } = getShared(config);

    let sessionId;
    try {
      ({ sessionId } = JSON.parse(ctx.job.metadata || '{}'));
    } catch {
      sessionId = undefined;
    }
    const call = sessionId ? await liveRepo.getById(sessionId).catch(() => null) : null;
    if (!call || call.status === 'ended') {
      logger.warn({ sessionId }, 'Refusing dispatch: no active live session');
      return;
    }
    const product = await productsRepo.getProductById(call.product_id);
    if (!product?.source_id) {
      logger.warn({ sessionId }, 'Refusing dispatch: product has no crawled knowledge');
      return;
    }
    const { pages } = await knowledge.getSourcePages(product.source_id);

    await ctx.connect();
    const room = ctx.room;
    const visitorIdentity = `visitor-${sessionId}`;

    let ended = false;
    let share = null;
    let session = null;
    ctx.addShutdownCallback(async () => {
      ended = true;
      await share?.stop().catch(() => {});
      await liveRepo.markEnded(sessionId).catch((error) => logger.error({ err: error }, 'markEnded failed'));
    });

    // Hard cap so an abandoned call can't run (and bill) forever.
    const maxTimer = setTimeout(async () => {
      try {
        await session?.say('We are at the end of our time for this demo. Thank you so much for joining, goodbye!').waitForPlayout();
      } finally {
        ctx.shutdown('max call duration reached');
      }
    }, config.maxCallMinutes * 60_000);
    ctx.addShutdownCallback(async () => clearTimeout(maxTimer));

    // --- website browser: warmed up hidden in the background while the conversation
    // starts; it is only shared on screen when a tool needs to show something.
    const sharePromise = config.screenShare
      ? createSiteBrowser({ room, websiteUrl: product.website_url, logger })
          .then(async (browser) => {
            if (ended) {
              await browser.stop();
              return null;
            }
            share = browser;
            return browser;
          })
          .catch((error) => {
            logger.error({ err: error }, 'Website browser could not start; continuing without screen share');
            return null;
          })
      : Promise.resolve(null);
    const UNAVAILABLE = 'Screen sharing is not available right now. Describe it in words instead.';

    const publish = (payload) =>
      room.localParticipant
        ?.publishData(encoder.encode(JSON.stringify(payload)), { reliable: true, topic: DATA_TOPIC })
        .catch(() => {});

    // --- human handover state
    let humanRequested = call.status === 'human_requested' || call.status === 'human_joined';
    let paused = false;

    const tools = {
      search_knowledge: llm.tool({
        description:
          'Search the product website content. Use it before answering any factual question about the product (features, pricing, integrations, policies, contact details).',
        parameters: z.object({ query: z.string().describe('What to look up, in a few words') }),
        execute: async ({ query }) => {
          const matches = await knowledge.search({ query, sourceId: product.source_id, topK: 5 });
          if (!matches.length) return 'Nothing relevant was found on the website.';
          return matches
            .map((m) => `[${m.pageTitle ?? 'Page'}] (${m.pageUrl})\n${m.content.slice(0, 1200)}`)
            .join('\n---\n');
        },
      }),

      request_human: llm.tool({
        description:
          'Bring a human colleague from the team into this call. Use it when the visitor asks for a person, wants a quote, negotiation or account-specific help, or when you cannot answer.',
        parameters: z.object({ reason: z.string().describe('Short reason, for the colleague') }),
        execute: async ({ reason }) => {
          if (humanRequested) return 'A colleague has already been asked to join. Tell the visitor they are on the way.';
          humanRequested = true;
          await liveRepo.requestHuman(sessionId, reason.slice(0, 500));
          publish({ type: 'human_requested', reason, by: 'agent' });
          return 'A colleague has been notified and will join shortly. Tell the visitor, and keep helping until they arrive.';
        },
      }),
    };

    const describe = (result) =>
      [
        `Now showing: ${result.title} (${result.url})`,
        result.headings.length ? `Headings: ${result.headings.join(' | ')}` : '',
        result.links.length ? `Links on this page:\n${result.links.join('\n')}` : '',
      ]
        .filter(Boolean)
        .join('\n');

    // Navigate first, then share, so the visitor never sees the previous page flash by.
    const showPage = async (url) => {
      const browser = await sharePromise;
      if (!browser) return UNAVAILABLE;
      const result = await browser.openPage(url);
      if (!result.ok) return result.error;
      await browser.show();
      return describe(result);
    };

    if (config.screenShare) {
      Object.assign(tools, {
        show_website: llm.tool({
          description:
            'Start sharing the product website on screen, at the given page. Only use it when seeing the website clearly helps the visitor, or when they ask to see it. Say you are going to show them first.',
          parameters: z.object({
            url: z.string().describe('Page to show: a URL from the page list, or the homepage URL'),
          }),
          execute: async ({ url }) => showPage(url),
        }),
        open_page: llm.tool({
          description:
            'Show a different page of the product website on the shared screen (starts sharing if needed). Use URLs from the page list or a previous result. Only the product website can be opened.',
          parameters: z.object({ url: z.string().describe('Absolute URL or a path like /pricing') }),
          execute: async ({ url }) => showPage(url),
        }),
        scroll_page: llm.tool({
          description: 'Scroll the shared website so the visitor sees more of the page.',
          parameters: z.object({ direction: z.enum(['down', 'up', 'top', 'bottom']) }),
          execute: async ({ direction }) => {
            const browser = await sharePromise;
            if (!browser) return UNAVAILABLE;
            await browser.show();
            await browser.scroll(direction);
            return `Scrolled ${direction}.`;
          },
        }),
        highlight_text: llm.tool({
          description:
            'Scroll to a short piece of text visible on the current page (a heading, button or phrase) and outline it, to point at what you are explaining.',
          parameters: z.object({ text: z.string().min(2).max(120) }),
          execute: async ({ text }) => {
            const browser = await sharePromise;
            if (!browser) return UNAVAILABLE;
            await browser.show();
            const result = await browser.highlight(text);
            return result.ok ? `Highlighted "${text}".` : result.error;
          },
        }),
        stop_sharing: llm.tool({
          description:
            'Stop sharing the screen. Use it when the visitor asks, or when you are done showing and the conversation moves on.',
          parameters: z.object({}),
          execute: async () => {
            const browser = await sharePromise;
            if (browser?.isSharing()) await browser.hide();
            return 'Screen sharing stopped.';
          },
        }),
      });
    }

    const agent = new voice.Agent({
      instructions: buildInstructions({
        productName: product.name,
        description: product.description,
        websiteUrl: product.website_url,
        visitorName: call.visitor_name,
        pages,
        canShareScreen: config.screenShare,
      }),
      tools,
    });

    session = new voice.AgentSession({
      vad: ctx.proc.userData.vad,
      stt: config.stt,
      llm: config.llm,
      tts: config.tts,
    });

    await session.start({
      agent,
      room,
      inputOptions: {
        participantIdentity: visitorIdentity,
        closeOnDisconnect: false,
        textEnabled: true,
        // Typed chat from the visitor. While a specialist leads, they read it instead.
        textInputCallback: (sess, event) => {
          if (paused) return;
          sess.interrupt();
          sess.generateReply({ userInput: event.text });
        },
      },
    });

    // --- visitor presence: allow a refresh/reconnect before ending the call
    let leaveTimer = null;
    room.on('participantDisconnected', (participant) => {
      if (participant.identity === visitorIdentity) {
        leaveTimer = setTimeout(() => ctx.shutdown('visitor left'), VISITOR_RECONNECT_GRACE_MS);
      } else if (isHuman(participant) && paused) {
        resume('Your colleague has left the call. Tell the visitor you are back and ask what else they would like to see.');
      }
    });

    const pause = async (name) => {
      if (paused || ended) return;
      paused = true;
      session.interrupt();
      try {
        await session.say(`${name} from our team has joined us. I'll let ${name} take it from here.`).waitForPlayout();
      } catch {
        // interrupted or closed
      }
      session.input.setAudioEnabled(false);
      publish({ type: 'ai_paused' });
    };

    const resume = (instructions) => {
      if (!paused || ended) return;
      paused = false;
      session.input.setAudioEnabled(true);
      publish({ type: 'ai_resumed' });
      session.generateReply({ instructions });
    };

    room.on('participantConnected', (participant) => {
      if (participant.identity === visitorIdentity && leaveTimer) {
        clearTimeout(leaveTimer);
        leaveTimer = null;
      }
      if (isHuman(participant)) {
        humanRequested = true;
        pause(participant.name?.split(' ')[0] || 'My colleague');
      }
    });

    room.on('dataReceived', (payload, participant, _kind, topic) => {
      if (topic !== DATA_TOPIC) return;
      let message;
      try {
        message = JSON.parse(decoder.decode(payload));
      } catch {
        return;
      }
      if (message?.type === 'ai_resume' && isHuman(participant)) {
        resume('Your colleague handed the call back to you. Briefly pick up where they left off and ask how you can help further.');
      } else if (message?.type === 'human_requested' && !participant && !paused) {
        // Sent by the API when the visitor pressed "Talk to a human".
        humanRequested = true;
        session.generateReply({
          instructions:
            'The visitor just asked to talk to a human. Confirm in one sentence that a colleague has been notified and will join shortly, and offer to keep going meanwhile.',
        });
      }
    });

    // A human may already be in the room (e.g. the agent restarted).
    const humanAlready = [...room.remoteParticipants.values()].find(isHuman);
    if (humanAlready) {
      await pause(humanAlready.name?.split(' ')[0] || 'My colleague');
    } else {
      session.generateReply({
        instructions: `Greet ${call.visitor_name} warmly by first name and introduce yourself as MetaMate, the guide for ${product.name}. Then ask one open question about what brought them here today or what they are hoping to solve. Do not start a tour and do not mention screen sharing yet. Two short sentences.`,
      });
    }
  },
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { agentName } = readAgentConfig();
  cli.runApp(
    new ServerOptions({
      agent: fileURLToPath(import.meta.url),
      agentName, // explicit dispatch: only rooms the API dispatches us to
      numIdleProcesses: 1,
    }),
  );
}
