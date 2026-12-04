import path from 'path';
import fs from 'fs';
import nodemailer from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';
import { env } from '../config/env';
import { logger } from '../config/logger';

let transporterInstance: nodemailer.Transporter<SMTPTransport.SentMessageInfo> | null = null;
let graphTokenCache: { token: string; expiresAt: number } | null = null;

const logoPath = path.resolve(__dirname, '../../assets/heosl-logo.png');

export function getMailer(): nodemailer.Transporter<SMTPTransport.SentMessageInfo> {
  if (!transporterInstance) {
    transporterInstance = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      ...(env.SMTP_USER
        ? {
            auth: {
              user: env.SMTP_USER,
              pass: env.SMTP_PASS,
            },
          }
        : {}),
      tls: {
        rejectUnauthorized: env.SMTP_TLS_REJECT_UNAUTHORIZED,
        // Office 365 STARTTLS compatibility
        minVersion: 'TLSv1.2',
      },
      pool: true,
      maxConnections: 5,
      maxMessages: 100,
    });
  }
  return transporterInstance;
}

/**
 * Obtains and caches an OAuth 2.0 Client Credentials token for Microsoft 365 Graph API.
 * Recommended for Office 365 tenants where Basic Auth / SMTP AUTH is disabled.
 */
async function getMsGraphAccessToken(): Promise<string> {
  if (graphTokenCache && graphTokenCache.expiresAt > Date.now() + 60_000) {
    return graphTokenCache.token;
  }

  if (!env.MSGRAPH_TENANT_ID || !env.MSGRAPH_CLIENT_ID || !env.MSGRAPH_CLIENT_SECRET) {
    throw new Error(
      'MAIL_DRIVER=msgraph requires MSGRAPH_TENANT_ID, MSGRAPH_CLIENT_ID, and MSGRAPH_CLIENT_SECRET.',
    );
  }

  const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(
    env.MSGRAPH_TENANT_ID,
  )}/oauth2/v2.0/token`;

  const body = new URLSearchParams({
    client_id: env.MSGRAPH_CLIENT_ID,
    client_secret: env.MSGRAPH_CLIENT_SECRET,
    scope: 'https://graph.microsoft.com/.default',
    grant_type: 'client_credentials',
  });

  const res = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Microsoft Graph OAuth token request failed (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as { access_token: string; expires_in: number };
  graphTokenCache = {
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in || 3600) * 1000,
  };
  return data.access_token;
}

async function sendViaMsGraph(options: {
  to: string[];
  subject: string;
  html: string;
}): Promise<void> {
  const senderEmail = env.MSGRAPH_SENDER_EMAIL || env.SMTP_FROM_EMAIL;
  if (!senderEmail) {
    throw new Error('MSGRAPH_SENDER_EMAIL (or SMTP_FROM_EMAIL) must be configured for Office 365 Graph.');
  }

  const accessToken = await getMsGraphAccessToken();
  const attachments: Array<Record<string, unknown>> = [];

  if (fs.existsSync(logoPath)) {
    const logoBytes = fs.readFileSync(logoPath).toString('base64');
    attachments.push({
      '@odata.type': '#microsoft.graph.fileAttachment',
      name: 'heosl-logo.png',
      contentType: 'image/png',
      contentId: 'heosl-logo@heritage',
      isInline: true,
      contentBytes: logoBytes,
    });
  }

  const sendUrl = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(
    senderEmail,
  )}/sendMail`;

  const res = await fetch(sendUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: {
        subject: options.subject,
        body: {
          contentType: 'HTML',
          content: options.html,
        },
        toRecipients: options.to.map((address) => ({
          emailAddress: { address },
        })),
        attachments,
      },
      saveToSentItems: false,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Microsoft Graph sendMail failed (${res.status}): ${errText}`);
  }

  logger.info('Email dispatched via Microsoft 365 Graph API', {
    senderEmail,
    to: options.to,
    subject: options.subject,
  });
}

export async function sendBrandedEmail(options: {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
}): Promise<void> {
  const recipients = Array.isArray(options.to) ? options.to : [options.to];

  if (env.MAIL_DRIVER === 'msgraph') {
    await sendViaMsGraph({
      to: recipients,
      subject: options.subject,
      html: options.html,
    });
    return;
  }

  const mailer = getMailer();
  const attachments = fs.existsSync(logoPath)
    ? [
        {
          filename: 'heosl-logo.png',
          path: logoPath,
          cid: 'heosl-logo@heritage',
        },
      ]
    : [];

  const info = await mailer.sendMail({
    from: `"${env.SMTP_FROM_NAME}" <${env.SMTP_FROM_EMAIL}>`,
    to: recipients.join(', '),
    subject: options.subject,
    html: options.html,
    text: options.text,
    attachments,
  });

  logger.info('Email dispatched via SMTP', {
    messageId: info.messageId,
    to: recipients,
    subject: options.subject,
  });
}
