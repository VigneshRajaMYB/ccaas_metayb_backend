import { AccessToken } from 'livekit-server-sdk';
import { RoomAgentDispatch, RoomConfiguration } from '@livekit/protocol';
import { readLivekitConfig, VOICE_AGENT_NAME } from '../../config/livekit.js';
import { errorSchema, tokenRequestSchema, tokenResponseSchema } from './livekit.schema.js';

export async function livekitRoutes(app) {
  const { url, apiKey, apiSecret } = readLivekitConfig();

  app.post('/token', {
    preHandler: app.authenticate,
    schema: {
      tags: ['LiveKit'],
      summary: 'Issue a LiveKit access token and dispatch the voice AI agent into the room',
      security: [{ bearerAuth: [] }],
      body: tokenRequestSchema,
      response: { 200: tokenResponseSchema, 401: errorSchema },
    },
  }, async (request) => {
    const { roomName } = request.body;

    const accessToken = new AccessToken(apiKey, apiSecret, {
      identity: request.user.sub,
      ttl: '10m',
    });
    accessToken.addGrant({
      roomJoin: true,
      room: roomName,
      canPublish: true,
      canSubscribe: true,
    });
    accessToken.roomConfig = new RoomConfiguration({
      agents: [new RoomAgentDispatch({ agentName: VOICE_AGENT_NAME })],
    });

    const token = await accessToken.toJwt();
    return { token, url, roomName };
  });
}
