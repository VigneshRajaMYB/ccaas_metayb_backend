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
