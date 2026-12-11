const DEFAULT_TIMEOUT_MS = 15_000;
const MAILTRAP_MANAGEMENT_URL = 'https://mailtrap.io/api';
const MAILTRAP_SANDBOX_SEND_URL = 'https://sandbox.api.mailtrap.io/api/send';
const MAILTRAP_LIVE_SEND_URL = 'https://send.api.mailtrap.io/api/send';

/**
 * Create a Mailtrap HTTP email client supporting both Sandbox Testing and Live Sending APIs.
 */
export function createMailtrapClient({
  apiToken,
  mode = 'sandbox',
  inboxId = null,
  fromEmail = 'noreply@metamate.demo',
  fromName = 'MetaMate Demo Team',
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  if (!apiToken) {
    throw new Error('MAILTRAP_API_TOKEN is required to create a Mailtrap client');
  }

  let resolvedInboxPromise = inboxId ? Promise.resolve(String(inboxId)) : null;

  async function requestJson(url, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        ...options,
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
          ...options.headers,
        },
      });
      const rawText = await response.text();
      let payload = null;
      if (rawText) {
        try {
          payload = JSON.parse(rawText);
        } catch {
          payload = rawText;
        }
      }
      if (!response.ok) {
        const detail = typeof payload === 'string' ? payload : JSON.stringify(payload);
        throw new Error(`Mailtrap API ${response.status}: ${detail.slice(0, 300)}`);
      }
      return payload;
    } finally {
      clearTimeout(timer);
    }
  }

  async function getSandboxInboxId() {
    if (!resolvedInboxPromise) {
      resolvedInboxPromise = (async () => {
        const accounts = await requestJson(`${MAILTRAP_MANAGEMENT_URL}/accounts`, { method: 'GET' });
        const accountId = Array.isArray(accounts) ? accounts[0]?.id : null;
        if (!accountId) {
          throw new Error('No Mailtrap account found for the configured API token');
        }
        const inboxes = await requestJson(
          `${MAILTRAP_MANAGEMENT_URL}/accounts/${accountId}/inboxes`,
          { method: 'GET' },
        );
        const firstInboxId = Array.isArray(inboxes) ? inboxes[0]?.id : null;
        if (!firstInboxId) {
          throw new Error(`No Mailtrap Sandbox inbox found under account ${accountId}`);
        }
        return String(firstInboxId);
      })().catch((err) => {
        // Clear cached failure so transient network errors can recover on the next send.
        resolvedInboxPromise = null;
        throw err;
      });
    }
    return resolvedInboxPromise;
  }

  return {
    async sendEmail({ toEmail, toName, subject, text, html }) {
      const endpoint =
        mode === 'live'
          ? MAILTRAP_LIVE_SEND_URL
          : `${MAILTRAP_SANDBOX_SEND_URL}/${await getSandboxInboxId()}`;

      return requestJson(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          from: { email: fromEmail, name: fromName },
          to: [{ email: toEmail, ...(toName ? { name: toName } : {}) }],
          subject,
          text,
          html,
        }),
      });
    },
  };
}
