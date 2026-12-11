function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatMeetingTime(preferredAt, timezone) {
  const date = preferredAt instanceof Date ? preferredAt : new Date(preferredAt);
  if (Number.isNaN(date.getTime())) return String(preferredAt);

  if (timezone) {
    try {
      const formatted = new Intl.DateTimeFormat('en-US', {
        dateStyle: 'full',
        timeStyle: 'short',
        timeZone: timezone,
      }).format(date);
      return `${formatted} (${timezone})`;
    } catch {
      // Fall back to UTC if the visitor submitted an unrecognized timezone string.
    }
  }

  return `${new Intl.DateTimeFormat('en-US', {
    dateStyle: 'full',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(date)} (UTC)`;
}

function buildEmailLayout({ heading, intro, productName, formattedTime, notes, ctaLabel, joinUrl, footerNote }) {
  const safeHeading = escapeHtml(heading);
  const safeIntro = escapeHtml(intro);
  const safeProduct = escapeHtml(productName);
  const safeTime = escapeHtml(formattedTime);
  const safeUrl = escapeHtml(joinUrl);
  const safeCta = escapeHtml(ctaLabel);
  const safeNotes = notes ? escapeHtml(notes) : null;
  const safeFooter = escapeHtml(footerNote);

  return `
<div style="font-family:Inter,Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;background:#f8fafc;">
  <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:28px;">
    <p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.08em;color:#4f46e5;text-transform:uppercase;">MetaMate Live Demo</p>
    <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:#0f172a;">${safeHeading}</h1>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#334155;">${safeIntro}</p>
    <div style="background:#f1f5f9;border-radius:8px;padding:16px;margin:0 0 20px;">
      <p style="margin:0 0 6px;font-size:14px;"><strong>Product:</strong> ${safeProduct}</p>
      <p style="margin:0;font-size:14px;"><strong>Scheduled time:</strong> ${safeTime}</p>
      ${safeNotes ? `<p style="margin:6px 0 0;font-size:14px;"><strong>Your notes:</strong> ${safeNotes}</p>` : ''}
    </div>
    <p style="margin:0 0 20px;">
      <a href="${safeUrl}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 20px;border-radius:8px;">${safeCta}</a>
    </p>
    <p style="margin:0 0 8px;font-size:12px;color:#64748b;">Or copy this link into your browser:<br /><a href="${safeUrl}" style="color:#4f46e5;word-break:break-all;">${safeUrl}</a></p>
    <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;" />
    <p style="margin:0;font-size:12px;color:#64748b;">${safeFooter}</p>
  </div>
</div>`.trim();
}

/**
 * Sends booking confirmation and pre-meeting reminder emails via Mailtrap.
 */
export function createBookingMailer({
  mailClient,
  demoLink,
  publicAppUrl = 'http://localhost:5173',
  reminderLeadMinutes = 3,
  logger,
}) {
  const baseUrl = String(publicAppUrl).replace(/\/+$/, '');

  function buildJoinUrl(productId) {
    const token = demoLink.encryptId(productId);
    return `${baseUrl}/video-meet?demo=${encodeURIComponent(token)}`;
  }

  return {
    buildJoinUrl,

    async sendBookingConfirmation({ productId, productName, name, email, preferredAt, timezone, notes }) {
      const formattedTime = formatMeetingTime(preferredAt, timezone);
      const joinUrl = buildJoinUrl(productId);
      const subject = `Demo Confirmed: ${productName} — ${formattedTime}`;
      const text = [
        `Hi ${name},`,
        '',
        `Your live AI demo for ${productName} is scheduled for ${formattedTime}.`,
        ...(notes ? [`Notes: ${notes}`] : []),
        '',
        `We will also send you a reminder ${reminderLeadMinutes} minutes before your meeting.`,
        `Join link: ${joinUrl}`,
        '',
        'See you soon,',
        'MetaMate Demo Team',
      ].join('\n');
      const html = buildEmailLayout({
        heading: `Hi ${name}, your demo is booked!`,
        intro: `Thanks for scheduling a live interactive demo of ${productName}. You will receive another reminder ${reminderLeadMinutes} minutes before we start.`,
        productName,
        formattedTime,
        notes,
        ctaLabel: 'Open Demo Link',
        joinUrl,
        footerNote: `A reminder email with your live video room link will arrive ${reminderLeadMinutes} minutes before the scheduled time.`,
      });

      const result = await mailClient.sendEmail({ toEmail: email, toName: name, subject, text, html });
      logger?.info({ toEmail: email, productName }, 'Sent demo booking confirmation email');
      return result;
    },

    async sendBookingReminder({ productId, productName, name, email, preferredAt, timezone, notes }) {
      const formattedTime = formatMeetingTime(preferredAt, timezone);
      const joinUrl = buildJoinUrl(productId);
      const subject = `Starting in ${reminderLeadMinutes} minutes: ${productName} Live Demo`;
      const text = [
        `Hi ${name},`,
        '',
        `Reminder: your live AI demo for ${productName} starts in ${reminderLeadMinutes} minutes (${formattedTime}).`,
        '',
        `Join your live demo here: ${joinUrl}`,
        '',
        'See you inside,',
        'MetaMate Demo Team',
      ].join('\n');
      const html = buildEmailLayout({
        heading: `Your ${productName} demo starts in ${reminderLeadMinutes} minutes`,
        intro: `Hi ${name}, your scheduled AI product walkthrough is almost ready. Click below whenever you are ready to connect.`,
        productName,
        formattedTime,
        notes,
        ctaLabel: 'Join Live Video Demo',
        joinUrl,
        footerNote: 'Powered by MetaMate · No account or password required.',
      });

      const result = await mailClient.sendEmail({ toEmail: email, toName: name, subject, text, html });
      logger?.info({ toEmail: email, productName }, 'Sent pre-meeting booking reminder email');
      return result;
    },
  };
}
