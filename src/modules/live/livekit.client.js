import {
  AccessToken,
  AgentDispatchClient,
  DataPacket_Kind,
  RoomServiceClient,
  TrackSource,
  WebhookReceiver,
} from 'livekit-server-sdk';

const encoder = new TextEncoder();

/**
 * Thin wrapper around the LiveKit server SDK (rooms, agent dispatch, tokens, data, webhooks).
 */
export function createLiveKitClient({ wsUrl, httpUrl, apiKey, apiSecret, agentName }) {
  const rooms = new RoomServiceClient(httpUrl, apiKey, apiSecret);
  const dispatch = new AgentDispatchClient(httpUrl, apiKey, apiSecret);
  const webhooks = new WebhookReceiver(apiKey, apiSecret);

  return {
    wsUrl,

    async createRoom(name) {
      // Close the room 60s after everyone leaves; 5 min if nobody ever joins.
      await rooms.createRoom({ name, emptyTimeout: 300, departureTimeout: 60, maxParticipants: 6 });
    },

    async dispatchAgent(roomName, metadata) {
      await dispatch.createDispatch(roomName, agentName, { metadata: JSON.stringify(metadata) });
    },

    async deleteRoom(name) {
      await rooms.deleteRoom(name);
    },

    async listRooms(names) {
      return rooms.listRooms(names);
    },

    async sendData(roomName, payload) {
      await rooms.sendData(roomName, encoder.encode(JSON.stringify(payload)), DataPacket_Kind.RELIABLE, {
        topic: 'metamate',
      });
    },

    async createToken({ roomName, identity, name, metadata, role }) {
      const token = new AccessToken(apiKey, apiSecret, {
        identity,
        name,
        ttl: '2h',
        metadata: metadata ? JSON.stringify(metadata) : undefined,
      });
      token.addGrant({
        room: roomName,
        roomJoin: true,
        canSubscribe: true,
        canPublish: true,
        // Everyone can send data: visitors need it for the typed chat (lk.chat text streams).
        // Control messages stay safe: the agent only obeys "ai_resume" from human-* identities
        // and only accepts chat text from the visitor it is linked to.
        canPublishData: true,
        canPublishSources:
          role === 'human'
            ? [TrackSource.MICROPHONE, TrackSource.CAMERA, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO]
            : [TrackSource.MICROPHONE, TrackSource.CAMERA],
      });
      return token.toJwt();
    },

    async receiveWebhook(body, authHeader) {
      return webhooks.receive(body, authHeader);
    },
  };
}
