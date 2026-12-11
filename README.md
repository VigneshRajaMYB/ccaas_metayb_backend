# ccaas_metayb_backend

Fastify API with PostgreSQL, Drizzle ORM, Zod request and response schemas, and Swagger UI.

## Run locally

1. Install dependencies with `npm ci`. Use Node.js 22 or newer.
2. Copy `.env.example` to `.env` if `.env` is missing. Set `DB_PASSWORD` to your PostgreSQL password and `JWT_SECRET` to a generated secret of at least 32 characters. Generate one with `node -p "require('node:crypto').randomBytes(32).toString('hex')"`.
3. Make sure the PostgreSQL database in `DB_DATABASE` exists. The local defaults point to `spm` on `localhost:5432`. If the database is missing, run `createdb -U postgres -h localhost -p 5432 spm` or create it through your PostgreSQL client.
4. Run `npm run db:migrate` to create the tables (`users`, `role_master`, `department_master`, `user_role_mapping`, `user_department_mapping`).
5. Run `npm run db:seed` to populate/reuse roles (`ADMIN`, `AGENT`), departments (`SALES`, `FINANCE`, `IT`), and initial seeded users.
6. Run `npm run dev` for watch mode or `npm start` for a normal launch.

The server verifies its PostgreSQL connection before listening on `127.0.0.1:3000` by default. The host and port are configurable in `.env`.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Check API and PostgreSQL readiness |
| POST | `/api/auth/register` | Create a user |
| POST | `/api/auth/login` | Get a signed access token that expires after one hour |
| GET | `/docs/` | Open Swagger UI and try requests |
| GET | `/docs/json` | Download the OpenAPI definition |

Registration and login accept JSON with `email` and `password` fields. Passwords must be 12–128 characters. They are stored as salted scrypt hashes.

## Booking emails

Mailtrap sandbox mode captures booking confirmations and reminders in the Mailtrap inbox; it does not deliver them to customers. To deliver customer emails, verify a sending domain in Mailtrap and configure the API server with `MAILTRAP_MODE=live`, a Mailtrap Sending API token in `MAILTRAP_API_TOKEN`, and a `MAILTRAP_FROM_EMAIL` on that verified domain. Set `PUBLIC_APP_URL` to the public frontend URL so reminder links work for customers, and restart the API after updating its environment. Check the API logs and Mailtrap sending activity if delivery fails. Booking creation can succeed even if its confirmation email fails.

## Source layout

| Path | Responsibility |
| --- | --- |
| `src/server.js` | Startup, initial database check, and shutdown |
| `src/app.js` | Fastify plugins and route registration |
| `src/config/server.js` | Host, port, and JWT settings |
| `src/config/db.js` | PostgreSQL environment validation and connection pool |
| `src/modules/auth/auth.routes.js` | HTTP requests and responses |
| `src/modules/auth/auth.service.js` | Registration and login logic |
| `src/modules/auth/auth.repo.js` | Drizzle database queries |
| `src/modules/auth/auth.db-schema.js` | Drizzle PostgreSQL table schema |
| `src/modules/auth/auth.schema.js` | Zod schemas used by Fastify and Swagger |
| `src/db/schema.js` | Drizzle PostgreSQL table schemas and relations |
| `src/db/index.js` | Drizzle ORM instance helper |
| `drizzle.config.js` | Drizzle Kit configuration |
| `scripts/migrate.js` | SQL migration runner (`npm run db:migrate`) |
| `scripts/seed.js` | Idempotent Drizzle seed script (`npm run db:seed`) |
| `migrations/` | PostgreSQL table definitions |

## Live AI video demos

Visitors who choose **Demo now** on `/videobot` join a LiveKit video call with **MetaMate**, a voice agent. MetaMate:
- shares the product's real website from a headless Chromium;
- presents it and answers questions from the crawled knowledge base;
- can bring in a human from the team.

The agent runs as a **separate worker process**, `src/agent/worker.js`, next to the API.

**Setup**
1. Put your LiveKit Cloud project's `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` in `.env` (see `.env.example`).
2. Install the browser used for the screen share: `npx playwright install chromium-headless-shell`.
3. Start the worker with `npm run agent:dev`, or `npm run agent:start` in production. It should log `registered worker`.
4. In LiveKit Cloud → Settings → Webhooks, add `https://<your-api-host>/api/livekit/webhook`. Calls are then marked ended as soon as their room closes. Without it, the worker still marks a call ended when the visitor leaves.

**How a call works**
1. `POST /api/demo/:token/sessions` creates a `live_sessions` row and a LiveKit room. It dispatches the agent by name (`LIVE_AGENT_NAME`) and returns the visitor's join token.
2. The worker loads the session, the product and its crawled pages. It opens the product website, publishes it as a screen-share track, and talks to the visitor.
3. The voice models are LiveKit Inference models (`AGENT_STT`, `AGENT_LLM`, `AGENT_TTS`), billed per minute or token on the LiveKit Cloud project. No other provider keys are needed.
4. The agent's tools:
   - `search_knowledge`: vector search over the product's chunks.
   - `open_page`: navigates within the product's own domain only; see `src/agent/site-guard.js`.
   - `scroll_page`, `highlight_text`.
   - `request_human`.
5. A human request comes either from the visitor (**Talk to a human**, `POST /api/demo/sessions/:sessionToken/human`) or from the agent.
6. The request appears in the dashboard's **Escalations** page. A specialist joins with `POST /api/live-sessions/:id/join`.
7. While the specialist is in the call, MetaMate pauses. **Let MetaMate continue** sends `{ type: "ai_resume" }` on the `metamate` data topic, and MetaMate takes over again.
8. Each call is capped at `AGENT_MAX_CALL_MINUTES`. At most `MAX_LIVE_DEMOS` calls run at once. Further visitors get a 503 and are offered **Schedule for later**.

**Deploying**
- The worker needs Chromium's system libraries, so deploy it with `Dockerfile.agent`; `render.yaml` has a `worker` service.
- Plan for about 1 GB of RAM per 2–3 concurrent calls.

| Path | Responsibility |
| --- | --- |
| `src/agent/worker.js` | LiveKit Agents entry: session loading, tools, human handover, shutdown |
| `src/agent/instructions.js` | System prompt built from the product and its crawled pages |
| `src/agent/browser-share.js` | Playwright browser, CDP screencast to the LiveKit screen-share track, page actions |
| `src/agent/site-guard.js` | Keeps navigation on the product's own domain |
| `src/modules/live/` | Live session API, LiveKit room/token/dispatch client, webhook |
