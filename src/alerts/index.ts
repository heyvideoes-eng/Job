import { createTransport } from 'nodemailer';
import { config } from '../config/index.js';
import { createLogger } from '../utils/logger.js';
import { withRetry } from '../utils/retry.js';

const logger = createLogger('alerts');

// ──────────────────────────────────────
// Email Alert
// ──────────────────────────────────────

export async function sendEmailAlert(
  subject: string,
  textBody: string,
  htmlBody?: string,
): Promise<{ success: boolean; error?: string }> {
  if (!config.smtpUser || !config.smtpPass || !config.alertEmailTo) {
    logger.warn('Email not configured, skipping');
    return { success: false, error: 'Email not configured' };
  }

  try {
    const transporter = createTransport({
      host: config.smtpHost,
      port: config.smtpPort,
      secure: config.smtpPort === 465,
      auth: {
        user: config.smtpUser,
        pass: config.smtpPass,
      },
    });

    await withRetry(
      async () => {
        await transporter.sendMail({
          from: `"Job Discovery Assistant" <${config.smtpUser}>`,
          to: config.alertEmailTo,
          subject,
          text: textBody,
          html: htmlBody,
        });
      },
      'Send email',
      { maxRetries: 3, baseDelayMs: 2000 },
    );

    logger.info(`Email sent to ${config.alertEmailTo}`);
    return { success: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error('Email send failed', { error: message });
    return { success: false, error: message };
  }
}

// ──────────────────────────────────────
// Slack Alert
// ──────────────────────────────────────

export async function sendSlackAlert(
  message: string,
): Promise<{ success: boolean; error?: string }> {
  if (!config.slackWebhookUrl) {
    logger.warn('Slack not configured, skipping');
    return { success: false, error: 'Slack webhook not configured' };
  }

  try {
    await withRetry(
      async () => {
        const response = await fetch(config.slackWebhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: message,
            unfurl_links: false,
            unfurl_media: false,
          }),
        });

        if (!response.ok) {
          throw new Error(`Slack webhook returned ${response.status}`);
        }
      },
      'Send Slack message',
      { maxRetries: 3, baseDelayMs: 1000 },
    );

    logger.info('Slack message sent');
    return { success: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error('Slack send failed', { error: message });
    return { success: false, error: message };
  }
}

// ──────────────────────────────────────
// Telegram Alert
// ──────────────────────────────────────

export async function sendTelegramAlert(
  message: string,
): Promise<{ success: boolean; error?: string }> {
  if (!config.telegramBotToken || !config.telegramChatId) {
    logger.warn('Telegram not configured, skipping');
    return { success: false, error: 'Telegram not configured' };
  }

  try {
    await withRetry(
      async () => {
        const url = `https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`;
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: config.telegramChatId,
            text: message,
            parse_mode: 'Markdown',
            disable_web_page_preview: true,
          }),
        });

        if (!response.ok) {
          const text = await response.text();
          throw new Error(`Telegram API returned ${response.status}: ${text}`);
        }
      },
      'Send Telegram message',
      { maxRetries: 3, baseDelayMs: 1000 },
    );

    logger.info(`Telegram message sent to chat ${config.telegramChatId}`);
    return { success: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error('Telegram send failed', { error: msg });
    return { success: false, error: msg };
  }
}

// ──────────────────────────────────────
// Dispatch All Alerts
// ──────────────────────────────────────

export interface AlertResults {
  email: { success: boolean; error?: string };
  slack: { success: boolean; error?: string };
  telegram: { success: boolean; error?: string };
}

export async function dispatchAlerts(
  emailSubject: string,
  emailText: string,
  emailHtml: string | undefined,
  slackMessage: string,
  telegramMessage: string,
): Promise<AlertResults> {
  logger.info('Dispatching alerts...');

  const [email, slack, telegram] = await Promise.all([
    sendEmailAlert(emailSubject, emailText, emailHtml),
    sendSlackAlert(slackMessage),
    sendTelegramAlert(telegramMessage),
  ]);

  const successCount = [email, slack, telegram].filter((r) => r.success).length;
  logger.info(`Alerts dispatched: ${successCount}/3 successful`);

  return { email, slack, telegram };
}
