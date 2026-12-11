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
import { readAgentConfig, readLiveKitConfig } from '../config/livekit.js';
import { isSmallTalk } from '../modules/analytics/analytics.classify.js';
import { createAnalyticsRepo } from '../modules/analytics/analytics.repo.js';
import { createAnalyticsService } from '../modules/analytics/analytics.service.js';
import { createEmbeddingsClient } from '../modules/knowledge/embeddings.client.js';
import { createKnowledgeRepo } from '../modules/knowledge/knowledge.repo.js';
import { createKnowledgeService } from '../modules/knowledge/knowledge.service.js';
import { createTextCipher } from '../modules/demo/demo-link.js';
import { createLiveKitClient } from '../modules/live/livekit.client.js';
import { createLiveRepo } from '../modules/live/live.repo.js';
import { createProductsRepo } from '../modules/products/products.repo.js';
import { createSiteBrowser } from './browser-share.js';
import { buildInstructions } from './instructions.js';

const DATA_TOPIC = 'metamate';
const VISITOR_RECONNECT_GRACE_MS = 30_000;
// How long MetaMate waits (after its goodbye) for the specialist's connection, to brief them.
const SPECIALIST_CONNECT_WAIT_MS = 8_000;
// How often MetaMate double-checks whether a specialist has taken the call.
const HANDOVER_WATCH_MS = 3_000;
// Same rule as the API's display name: "jane.doe@x.com" -> "Jane".
const specialistNameFromEmail = (email) =>
  String(email || '').split('@')[0].split(/[._-]+/).filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join(' ');
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const isHuman = (participant) => participant?.identity?.startsWith('human-');

function resolveDemoAuth(product, logger) {
  if (!product?.demo_auth_required || !product.demo_auth_email || !product.demo_auth_password_encrypted) {
    return null;
  }
  const secret = process.env.DEMO_LINK_SECRET || process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    logger?.warn({ productId: product.id }, 'Demo auth skipped: missing DEMO_LINK_SECRET / JWT_SECRET');
    return null;
  }
  const password = createTextCipher(secret, 'metamate-demo-auth').decryptText(
    product.demo_auth_password_encrypted,
  );
  if (!password) {
    logger?.warn({ productId: product.id }, 'Demo auth skipped: could not decrypt test password');
    return null;
  }
  return {
    loginUrl: product.demo_login_url ?? null,
    email: product.demo_auth_email,
    password,
  };
}

function normalizeUrlKey(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return String(rawUrl || '').replace(/\/+$/, '');
  }
}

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
      analytics: createAnalyticsService({ repo: createAnalyticsRepo(db) }),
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
    const { liveRepo, productsRepo, knowledge, analytics } = getShared(config);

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
    const { source, pages } = await knowledge.getSourcePages(product.source_id);
    // Loaded per call, so department changes apply without restarting the worker.
    const departments = await liveRepo.listDepartments().catch(() => []);
    const demoAuth = resolveDemoAuth(product, logger);

    await ctx.connect();
    const room = ctx.room;
    const visitorIdentity = `visitor-${sessionId}`;

    let ended = false;
    let share = null;
    let session = null;
    // Set when a specialist takes over: MetaMate leaves, but the call goes on without it.
    let handedOver = false;
    let handoverWatch = null; // interval: see "Safety net" below
    ctx.addShutdownCallback(async () => {
      ended = true;
      await share?.stop().catch(() => {});
      if (handedOver) return;
      await liveRepo.markEnded(sessionId).catch((error) => logger.error({ err: error }, 'markEnded failed'));
    });

    // --- website browser: warmed up hidden in the background while the conversation
    // starts; it is only shared on screen when a tool needs to show something.
    const sharePromise = config.screenShare
      ? createSiteBrowser({ room, websiteUrl: product.website_url, demoAuth, logger })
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

    // Ends the call for everyone: deleting the room disconnects the visitor (their page
    // shows the "thanks" screen) and any specialist, then this job shuts down.
    let ending = false;
    const endCall = async (reason) => {
      if (ending) return;
      ending = true;
      publish({ type: 'call_ended', by: 'agent' });
      await liveRepo.markEnded(sessionId).catch((error) => logger.error({ err: error }, 'markEnded failed'));
      try {
        await createLiveKitClient(readLiveKitConfig()).deleteRoom(room.name);
      } catch (error) {
        logger.warn({ err: error, sessionId }, 'Could not delete LiveKit room');
      }
      ctx.shutdown(reason);
    };

    // end_call: hang up once the goodbye has finished playing (or right away if none comes).
    let endRequested = false;
    const requestEnd = () => {
      if (endRequested) return;
      endRequested = true;
      const reason = 'visitor ended the call';
      setTimeout(() => {
        if (session?.agentState !== 'speaking') endCall(reason);
      }, 4000);
      setTimeout(() => endCall(reason), 20_000);
    };

    // --- human handover state
    let humanRequested = call.status === 'human_requested' || call.status === 'human_joined';
    let paused = false;

    // --- question analytics: one row per visitor turn (spoken or typed), saved once
    // the next turn starts or the call ends, so it holds every knowledge search
    // and every reply sentence. Failures are logged and never affect the call.
    const recordQuestion = (entry) =>
      analytics
        .recordQuestion({
          channel: 'live_call',
          liveSessionId: sessionId,
          productId: product.id,
          askedBy: call.visitor_name,
          ...entry,
          // The product's department, unless a handover routed it to another team.
          departmentId: entry.departmentId ?? source.departmentId ?? undefined,
        })
        .catch((error) => logger.warn({ err: error }, 'Could not record question analytics'));
    let turn = null;
    const flushTurn = () => {
      if (!turn) return Promise.resolve();
      const { question, matches, searched, replies, category, departmentId } = turn;
      turn = null;
      return recordQuestion({ question, matches, searched, category, departmentId, answerSnippet: replies.join(' ') });
    };
    ctx.addShutdownCallback(flushTurn);

    const tools = {
      search_knowledge: llm.tool({
        description:
          'Search the product website content. Use it before answering any factual question about the product (features, pricing, integrations, policies, contact details).',
        parameters: z.object({ query: z.string().describe('What to look up, in a few words') }),
        execute: async ({ query }) => {
          const matches = await knowledge.search({ query, sourceId: product.source_id, topK: 5 });
          if (turn) {
            turn.searched = true;
            turn.matches.push(...matches.map((match) => ({ similarity: match.similarity })));
          }
          if (!matches.length) return 'Nothing relevant was found on the website.';
          return matches
            .map((m) => `[${m.pageTitle ?? 'Page'}] (${m.pageUrl})\n${m.content.slice(0, 1200)}`)
            .join('\n---\n');
        },
      }),

      request_human: llm.tool({
        description:
          'Bring a human colleague from the team into this call. Use it when the visitor asks for a person, wants a quote, negotiation or account-specific help, or when you cannot answer.' +
          (departments.length ? ' Pick the team that fits the need best.' : ''),
        parameters: z.object({
          reason: z.string().describe('Short reason, for the colleague'),
          ...(departments.length
            ? {
                department: z
                  .enum(departments.map((d) => d.name))
                  .optional()
                  .describe('The team to route to, if one clearly fits; leave out if unsure'),
              }
            : {}),
        }),
        execute: async ({ reason, department }) => {
          if (humanRequested) return 'A colleague has already been asked to join. Tell the visitor they are on the way.';
          const team = departments.find((d) => d.name === department) ?? null;
          if (!(await liveRepo.requestHuman(sessionId, reason.slice(0, 300), team?.id ?? null))) {
            return 'A colleague is already in or on the way to this call.';
          }
          humanRequested = true;
          // The department the handover was routed to (the chosen team, else the product's).
          const routedTo = (await liveRepo.getById(sessionId).catch(() => null))?.department_id ?? undefined;
          if (turn) Object.assign(turn, { category: 'escalation', departmentId: routedTo });
          else recordQuestion({ question: reason, category: 'escalation', searched: false, departmentId: routedTo });
          publish({ type: 'human_requested', reason, by: 'agent' });

          const ready = await liveRepo.countReadyAgents(team?.id ?? null).catch(() => null);
          const label = team ? `someone from ${team.name.toLowerCase()}` : 'a colleague';
          if (!ready) return `The team has been notified. Tell the visitor ${label} will join shortly, and keep helping until they arrive.`;
          if (team && ready.inDepartment > 0) {
            return `${label} is available and has been alerted. Tell the visitor they will join in a moment, and keep helping until they arrive.`;
          }
          if (ready.total > 0) {
            return `Nobody from that team is free right now, so the available colleagues have been alerted instead. Tell the visitor a colleague will join shortly, and keep helping until they arrive.`;
          }
          return 'The team has been notified, but nobody is available this very moment. Tell the visitor honestly that a colleague will join as soon as one is free, keep helping meanwhile, and offer to schedule a follow-up demo if they would rather not wait.';
        },
      }),

      end_call: llm.tool({
        description:
          'End the call. Use it when the visitor wants to finish (for example "end the call", "hang up", "bye", "that is all, thanks"). Say a short goodbye in the same turn, before calling it.',
        parameters: z.object({}),
        execute: async (_args, { ctx: run }) => {
          await run.waitForPlayout().catch(() => {});
          requestEnd();
          return 'The call will hang up as soon as you finish speaking. If you have not said goodbye yet, say one short warm goodbye now (a few words); otherwise say nothing.';
        },
      }),
    };

    const describe = (result) =>
      [
        `Now showing: ${result.title} (${result.url})`,
        result.headings.length ? `Sections on this page: ${result.headings.join(' | ')}` : '',
        result.links.length ? `Links on this page:\n${result.links.join('\n')}` : '',
        'To talk about any of these sections, call show_section first so the visitor sees it while you explain.',
      ]
        .filter(Boolean)
        .join('\n');

    // Navigate first, then share, so the visitor never sees the previous page or login form flash by.
    const showPage = async (url) => {
      const browser = await sharePromise;
      if (!browser) return UNAVAILABLE;

      let auth = browser.getAuthStatus();
      if (auth.configured && !auth.authenticated) {
        await browser.loginDemo();
        auth = browser.getAuthStatus();
      }

      const current = await browser.currentPage().catch(() => null);
      const requestedKey = normalizeUrlKey(url);
      const entryKeys = [product.website_url, demoAuth?.loginUrl].filter(Boolean).map(normalizeUrlKey);

      if (auth.authenticated && current && entryKeys.includes(requestedKey)) {
        await browser.show();
        return `Authenticated demo session active.\n${describe(current)}`;
      }

      const result = await browser.openPage(url);
      if (!result.ok) return result.error;
      await browser.show();
      return auth.configured && !auth.authenticated
        ? `Note: automatic test login could not complete (${auth.error || 'login required'}). Showing the current page.\n${describe(result)}`
        : describe(result);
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
            const result = await browser.scroll(direction);
            if (!result.ok) return result.error;
            const edge = result.atBottom ? ' This is the bottom of the page.' : result.atTop ? ' This is the top of the page.' : '';
            return `Scrolled ${direction}.${edge}\nOn screen now:\n${result.visible}\nExplain what is on screen now.`;
          },
        }),
        show_section: llm.tool({
          description:
            'Scroll the shared website to a section, tab or heading about a topic, open it if it is a tab, and outline it. Call it BEFORE you explain that part, so what the visitor sees matches what you say.',
          parameters: z.object({
            topic: z.string().min(2).max(120).describe('The section heading or topic, e.g. "Supply Chain" or "Industries"'),
          }),
          execute: async ({ topic }) => {
            const browser = await sharePromise;
            if (!browser) return UNAVAILABLE;
            await browser.show();
            const result = await browser.showSection(topic);
            if (!result.ok) return result.error;
            return `Now showing the "${result.section}" section.\nOn screen now:\n${result.visible}\nExplain this, briefly, in your own words.`;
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
        ...(demoAuth
          ? {
              reauthenticate_demo: llm.tool({
                description:
                  'Re-authenticate the hidden demo browser with the stored test account if the logged-in session timed out.',
                parameters: z.object({}),
                execute: async () => {
                  const browser = await sharePromise;
                  if (!browser) return UNAVAILABLE;
                  const result = await browser.loginDemo();
                  if (!result.ok) return result.error || 'Could not sign into the demo account.';
                  await browser.show();
                  return `Signed back into the test demo session.\n${describe(result)}`;
                },
              }),
            }
          : {}),
      });
    }

    const agent = new voice.Agent({
      instructions: buildInstructions({
        productName: product.name,
        description: product.description,
        websiteUrl: product.website_url,
        visitorName: call.visitor_name,
        pages,
        departments,
        canShareScreen: config.screenShare,
        hasDemoAuth: Boolean(demoAuth),
      }),
      tools,
    });

    session = new voice.AgentSession({
      vad: ctx.proc.userData.vad,
      stt: config.stt,
      llm: config.llm,
      tts: config.tts,
    });

    session.on(voice.AgentSessionEventTypes.ConversationItemAdded, ({ item }) => {
      const text = item.textContent?.trim();
      if (item.role === 'user') {
        flushTurn();
        turn = text && !isSmallTalk(text)
          ? { question: text, matches: [], searched: false, replies: [], category: undefined }
          : null;
      } else if (item.role === 'assistant' && turn && text) {
        turn.replies.push(text);
      }
    });

    await session.start({
      agent,
      room,
      inputOptions: {
        participantIdentity: visitorIdentity,
        closeOnDisconnect: false,
        textEnabled: true,
        // Typed chat from the visitor (ignored once a specialist has taken over).
        textInputCallback: (sess, event) => {
          if (paused) return;
          sess.interrupt();
          sess.generateReply({ userInput: event.text });
        },
      },
    });

    session.on(voice.AgentSessionEventTypes.AgentStateChanged, (event) => {
      if (endRequested && event.oldState === 'speaking' && event.newState !== 'speaking') {
        setTimeout(() => endCall('visitor ended the call'), 500);
      }
    });

    // --- visitor presence: allow a refresh/reconnect before ending the call
    let leaveTimer = null;
    room.on('participantDisconnected', (participant) => {
      if (participant.identity === visitorIdentity) {
        leaveTimer = setTimeout(() => ctx.shutdown('visitor left'), VISITOR_RECONNECT_GRACE_MS);
      }
    });

    // What was said so far, for the specialist who takes over (sent only to them).
    const recentConversation = () =>
      session.history.items
        .filter((item) => item.type === 'message' && (item.role === 'user' || item.role === 'assistant'))
        .map((item) => ({ from: item.role === 'user' ? 'visitor' : 'metamate', text: item.textContent?.trim() ?? '' }))
        .filter((line) => line.text)
        .slice(-12);

    // The specialist who is taking over: as soon as the API says they accepted (their
    // video may take a few seconds to connect), MetaMate says goodbye and leaves.
    const specialistHere = () => [...room.remoteParticipants.values()].find(isHuman);
    const waitForSpecialist = (ms) =>
      new Promise((resolve) => {
        const present = specialistHere();
        if (present) return resolve(present);
        const onJoin = (participant) => {
          if (!isHuman(participant)) return;
          clearTimeout(timer);
          room.off('participantConnected', onJoin);
          resolve(participant);
        };
        const timer = setTimeout(() => {
          room.off('participantConnected', onJoin);
          resolve(specialistHere() ?? null);
        }, ms);
        room.on('participantConnected', onJoin);
      });

    // Say goodbye, brief the specialist (only them), stop sharing and leave the call to the humans.
    const handOver = async (specialistName, trigger) => {
      if (paused || ended) return;
      paused = true;
      humanRequested = true;
      clearInterval(handoverWatch);
      logger.info({ sessionId, trigger }, 'Handing the call over to a specialist');
      const name = specialistName?.split(' ')[0] || 'My colleague';
      const briefing = recentConversation(); // before the goodbye, so it isn't included
      session.interrupt();
      session.input.setAudioEnabled(false);
      try {
        const goodbye = session.say(
          `${name} from our team is joining now, so I'll hand you over. It was lovely talking with you!`,
          { allowInterruptions: false },
        );
        await Promise.race([goodbye.waitForPlayout(), new Promise((r) => setTimeout(r, 8000))]);
      } catch {
        // interrupted or closed
      }
      await share?.stop().catch(() => {});
      share = null;
      // The briefing goes only to the specialist, so give their connection a moment.
      const human = await waitForSpecialist(SPECIALIST_CONNECT_WAIT_MS);
      if (human) {
        await room.localParticipant
          ?.publishData(encoder.encode(JSON.stringify({ type: 'handover_context', lines: briefing })), {
            reliable: true,
            topic: DATA_TOPIC,
            destination_identities: [human.identity],
          })
          .catch(() => {});
      } else {
        logger.warn({ sessionId }, 'Specialist had not connected yet; leaving without briefing them');
      }
      handedOver = true;
      await publish({ type: 'ai_left' });
      ctx.shutdown('handed over to a specialist');
    };

    room.on('participantConnected', (participant) => {
      if (participant.identity === visitorIdentity && leaveTimer) {
        clearTimeout(leaveTimer);
        leaveTimer = null;
      }
      if (isHuman(participant)) {
        logger.info({ sessionId, identity: participant.identity }, 'Specialist connected');
        handOver(participant.name, 'participant');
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
      logger.debug({ type: message?.type, from: participant?.identity ?? 'server' }, 'Room data message');
      if (message?.type === 'human_joining' && !participant) {
        // Sent by the API the moment a specialist accepts the call.
        handOver(message.name, 'data');
        return;
      }
      if (message?.type === 'human_requested' && !participant && !paused) {
        // Sent by the API when the visitor pressed "Talk to a human".
        humanRequested = true;
        session.generateReply({
          instructions:
            'The visitor just asked to talk to a human. Confirm in one sentence that a colleague has been notified and will join shortly, and offer to keep going meanwhile.',
        });
      }
    });

    // Safety net if the "human_joining" message or the connect event is missed: the database
    // says a specialist took the call, or one is in the room, so hand over anyway.
    handoverWatch = setInterval(async () => {
      if (paused || ended) return;
      const inRoom = specialistHere();
      if (inRoom) return handOver(inRoom.name, 'room-check');
      const latest = await liveRepo.getById(sessionId).catch(() => null);
      if (latest?.status === 'human_joined') {
        handOver(specialistNameFromEmail(latest.human_agent_email), 'db-poll');
      }
    }, HANDOVER_WATCH_MS);
    ctx.addShutdownCallback(async () => clearInterval(handoverWatch));

    // A specialist is already in the room (e.g. the agent restarted): the call is theirs.
    const humanAlready = [...room.remoteParticipants.values()].find(isHuman);
    if (humanAlready) {
      handedOver = true;
      ctx.shutdown('a specialist already leads this call');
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
