import './env.js';
import { z } from 'zod';

const emptyToUndefined = (value) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const mailEnv = z.object({
  MAILTRAP_API_TOKEN: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  MAILTRAP_MODE: z.enum(['sandbox', 'live']).default('sandbox'),
  MAILTRAP_INBOX_ID: z.preprocess(emptyToUndefined, z.string().regex(/^\d+$/, 'MAILTRAP_INBOX_ID must be numeric').optional()),
  MAILTRAP_FROM_EMAIL: z.email().default('noreply@metamate.demo'),
  MAILTRAP_FROM_NAME: z.string().trim().min(1).default('MetaMate Demo Team'),
  PUBLIC_APP_URL: z.url().default('http://localhost:5173'),
  BOOKING_REMINDER_MINUTES: z.coerce.number().int().min(1).max(120).default(3),
});

/**
 * Read Mailtrap and booking-reminder email settings from environment variables.
 */
export function readMailConfig() {
  const config = mailEnv.parse(process.env);
  return {
    enabled: Boolean(config.MAILTRAP_API_TOKEN),
    apiToken: config.MAILTRAP_API_TOKEN ?? null,
    mode: config.MAILTRAP_MODE,
    inboxId: config.MAILTRAP_INBOX_ID ?? null,
    fromEmail: config.MAILTRAP_FROM_EMAIL,
    fromName: config.MAILTRAP_FROM_NAME,
    publicAppUrl: config.PUBLIC_APP_URL.replace(/\/+$/, ''),
    reminderLeadMinutes: config.BOOKING_REMINDER_MINUTES,
  };
}
