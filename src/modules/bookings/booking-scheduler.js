const DEFAULT_POLL_INTERVAL_MS = 15_000;

/**
 * Periodically checks for upcoming demo bookings and dispatches the 3-minute reminder emails.
 */
export function createBookingScheduler({
  bookingsRepo,
  mailer,
  leadMinutes = 3,
  graceMinutes = 10,
  maxAttempts = 3,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  logger,
}) {
  let timer = null;
  let running = false;

  async function runOnce() {
    if (running) return 0;
    running = true;
    let sentCount = 0;

    try {
      const dueBookings = await bookingsRepo.findAndClaimDueReminders({
        leadMinutes,
        graceMinutes,
        maxAttempts,
      });

      for (const row of dueBookings) {
        try {
          await mailer.sendBookingReminder({
            id: row.id,
            productId: row.product_id,
            productName: row.product_name,
            name: row.name,
            email: row.email,
            preferredAt: row.preferred_at,
            timezone: row.timezone,
            notes: row.notes,
          });
          await bookingsRepo.markReminderSent(row.id);
          sentCount += 1;
        } catch (error) {
          logger?.error({ err: error, bookingId: row.id }, 'Failed to send booking reminder email');
          await bookingsRepo
            .recordReminderError(row.id, error?.message || 'Failed to send reminder email')
            .catch(() => {});
        }
      }
    } catch (error) {
      logger?.error({ err: error }, 'Booking reminder poll failed');
    } finally {
      running = false;
    }

    return sentCount;
  }

  return {
    runOnce,

    start() {
      if (timer) return;
      // Kick off one immediate check so reminders aren't delayed after a server restart.
      void runOnce();
      timer = setInterval(() => {
        void runOnce();
      }, pollIntervalMs);
      timer.unref?.();
    },

    stop() {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
    },
  };
}
