import { createAuthRepo } from './auth.repo.js';
import { credentialsSchema, errorSchema, loginResponseSchema, registerSchema, userSchema } from './auth.schema.js';
import { createAuthService } from './auth.service.js';

export async function authRoutes(app, { db }) {
  const auth = createAuthService(createAuthRepo(db));

  app.post('/register', {
    schema: {
      tags: ['Auth'],
      summary: 'Register a user',
      body: registerSchema,
      response: { 201: userSchema, 400: errorSchema, 409: errorSchema },
    },
  }, async (request, reply) => {
    const user = await auth.register(request.body);
    return reply.code(201).send(user);
  });

  app.post('/login', {
    schema: {
      tags: ['Auth'],
      summary: 'Sign in and get an access token',
      body: credentialsSchema,
      response: { 200: loginResponseSchema, 400: errorSchema, 401: errorSchema },
    },
  }, async (request, reply) => {
    const user = await auth.login(request.body);
    const accessToken = await reply.jwtSign({ sub: user.id });
    return { accessToken, user };
  });
}
