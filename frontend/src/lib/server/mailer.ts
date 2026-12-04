import fs from 'fs';
import path from 'path';
import nodemailer from 'nodemailer';

const logoPath = path.join(process.cwd(), 'public', 'brand', 'heosl-logo.png');

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatBytesHuman(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, exp)).toFixed(exp === 0 ? 0 : 2)} ${units[exp]}`;
}

function formatDateUtc(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(iso));
}

function wrapBrandedLayout(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"/><title>${escapeHtml(title)}</title></head>
  <body style="margin:0;padding:0;background:#F4F6FB;font-family:Inter,Segoe UI,Arial,sans-serif;color:#1F2430;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F6FB;padding:24px 12px;">
      <tr><td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#FFFFFF;border:1px solid #DCE2F0;border-radius:6px;overflow:hidden;">
          <tr><td style="background:#1C306F;padding:22px 24px 16px;text-align:center;">
            <div style="display:inline-block;background:#FFFFFF;border-radius:5px;padding:10px 14px;">
              <img src="cid:heosl-logo@heritage" alt="HERITAGE — HEOSL" width="120" style="display:block;border:0;" />
            </div>
            <p style="margin:10px 0 0;font-size:11px;letter-spacing:2.4px;text-transform:uppercase;color:#DCE4F7;font-weight:700;">HERITAGE SECURE FILE EXCHANGE</p>
          </td></tr>
          <tr><td style="padding:26px 30px;font-size:14px;line-height:1.65;color:#2E3440;">${bodyHtml}</td></tr>
          <tr><td style="background:#1C306F;padding:15px 20px;text-align:center;">
            <div style="font-size:18px;font-weight:800;letter-spacing:5px;color:#FFFFFF;">HEOSL</div>
            <div style="margin-top:4px;font-size:11px;color:#C8D3EE;">Heritage Energy Operational Services Limited</div>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body></html>`;
}

export async function sendMail(params: {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
}): Promise<void> {
  const recipients = Array.isArray(params.to) ? params.to : [params.to];
  const driver = (process.env.MAIL_DRIVER || 'smtp').toLowerCase();

  if (driver === 'msgraph') {
    const tenantId = process.env.MSGRAPH_TENANT_ID;
    const clientId = process.env.MSGRAPH_CLIENT_ID;
    const clientSecret = process.env.MSGRAPH_CLIENT_SECRET;
    const sender = process.env.MSGRAPH_SENDER_EMAIL || process.env.SMTP_FROM_EMAIL;
    if (!tenantId || !clientId || !clientSecret || !sender) {
      throw new Error('Missing MSGRAPH_* environment variables.');
    }

    const tokRes = await fetch(
      `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          scope: 'https://graph.microsoft.com/.default',
          grant_type: 'client_credentials',
        }).toString(),
      },
    );
    const tokData = (await tokRes.json()) as { access_token?: string };
    if (!tokRes.ok || !tokData.access_token) {
      throw new Error('Failed to fetch Microsoft Graph access token.');
    }

    const attachments: Array<Record<string, unknown>> = [];
    if (fs.existsSync(logoPath)) {
      attachments.push({
        '@odata.type': '#microsoft.graph.fileAttachment',
        name: 'heosl-logo.png',
        contentType: 'image/png',
        contentId: 'heosl-logo@heritage',
        isInline: true,
        contentBytes: fs.readFileSync(logoPath).toString('base64'),
      });
    }

    const sendRes = await fetch(
      `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(sender)}/sendMail`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokData.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            subject: params.subject,
            body: { contentType: 'HTML', content: params.html },
            toRecipients: recipients.map((address) => ({ emailAddress: { address } })),
            attachments,
          },
          saveToSentItems: false,
        }),
      },
    );
    if (!sendRes.ok) {
      throw new Error(`Microsoft Graph sendMail failed (${sendRes.status})`);
    }
    return;
  }

  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = (process.env.SMTP_SECURE || 'false').toLowerCase() === 'true';
  const user = process.env.SMTP_USER || '';
  const pass = (process.env.SMTP_PASS || '').replace(/\s+/g, '');
  const fromName = process.env.SMTP_FROM_NAME || 'HERITAGE (HEOSL) File Share';
  const fromEmail = process.env.SMTP_FROM_EMAIL || user;

  if (!user || !pass) {
    console.warn('SMTP_USER / SMTP_PASS not set — skipping outbound SMTP send.');
    return;
  }

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    tls: { minVersion: 'TLSv1.2' },
  });

  const attachments = fs.existsSync(logoPath)
    ? [{ filename: 'heosl-logo.png', path: logoPath, cid: 'heosl-logo@heritage' }]
    : [];

  await transporter.sendMail({
    from: `"${fromName}" <${fromEmail}>`,
    to: recipients.join(', '),
    subject: params.subject,
    html: params.html,
    text: params.text,
    attachments,
  });
}

export async function sendDownloadLinkEmail(params: {
  to: string;
  senderName: string;
  senderEmail: string;
  fileName: string;
  fileSizeBytes: number;
  expiresAtIso: string;
  downloadPageUrl: string;
  note?: string | null;
}) {
  const subject = `[HEOSL] ${params.senderName} shared "${params.fileName}" with you`;
  const html = wrapBrandedLayout(
    subject,
    `<h1 style="margin:0 0 12px;font-family:Georgia,serif;font-size:22px;color:#4C4C4E;">A Secure File Has Been Shared With You</h1>
     <p style="margin:0 0 14px;"><strong>${escapeHtml(params.senderName)}</strong> (${escapeHtml(params.senderEmail)}) shared a protected file with you via HERITAGE (HEOSL).</p>
     <div style="margin:16px 0;padding:14px 16px;background:#F4F6FB;border:1px solid #DCE2F0;border-radius:5px;font-size:13px;line-height:1.7;">
       <div><strong>File:</strong> ${escapeHtml(params.fileName)}</div>
       <div><strong>Size:</strong> ${formatBytesHuman(params.fileSizeBytes)}</div>
       <div><strong>Available Until:</strong> ${formatDateUtc(params.expiresAtIso)}</div>
     </div>
     ${params.note ? `<div style="margin:14px 0;padding:12px 14px;background:#F4F6FB;border-left:4px solid #1C306F;font-size:13px;"><strong>Message:</strong><br/>${escapeHtml(params.note)}</div>` : ''}
     <p style="margin:14px 0;">Open the link below and <strong>verify your email address first</strong>. Once verified, your single-use <strong>6-digit OTP verification code</strong> will be sent immediately.</p>
     <div style="text-align:center;margin:24px 0;">
       <a href="${escapeHtml(params.downloadPageUrl)}" style="display:inline-block;background:#1C306F;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:14px;padding:13px 28px;border-radius:5px;">Open Secure Download Page</a>
     </div>
     <p style="font-size:12px;color:#6B7280;word-break:break-all;">Direct link: <a href="${escapeHtml(params.downloadPageUrl)}" style="color:#1C306F;">${escapeHtml(params.downloadPageUrl)}</a></p>`,
  );
  const text = `HERITAGE (HEOSL) Secure File Shared\nFrom: ${params.senderName} (${params.senderEmail})\nFile: ${params.fileName} (${formatBytesHuman(params.fileSizeBytes)})\nExpires: ${formatDateUtc(params.expiresAtIso)}\n\nOpen link and verify your email to receive your 6-digit OTP:\n${params.downloadPageUrl}`;
  await sendMail({ to: params.to, subject, html, text });
}

export async function sendOtpAndSenderCopyEmails(params: {
  recipientEmail: string;
  senderName: string;
  senderEmail: string;
  fileName: string;
  otpCode: string;
  otpTtlMinutes: number;
  isResend?: boolean;
}) {
  const spaced = params.otpCode.split('').join(' ');
  const subject = params.isResend
    ? '[HEOSL] Your new 6-digit verification code (OTP)'
    : '[HEOSL] Your 6-digit verification code (OTP)';

  const recipientHtml = wrapBrandedLayout(
    subject,
    `<h1 style="margin:0 0 12px;font-family:Georgia,serif;font-size:22px;color:#4C4C4E;">One-Time Verification Code</h1>
     <p style="margin:0 0 14px;">Your email was verified. Use this single-use 6-digit code to unlock <strong>${escapeHtml(params.fileName)}</strong>:</p>
     <div style="margin:22px 0;padding:20px;background:#F4F6FB;border:2px solid #1C306F;border-radius:6px;text-align:center;">
       <div style="font-size:11px;font-weight:700;letter-spacing:2px;color:#4C4C4E;margin-bottom:8px;">VERIFICATION CODE</div>
       <div style="font-family:'Courier New',Consolas,monospace;font-size:34px;font-weight:800;letter-spacing:10px;color:#1C306F;">${escapeHtml(spaced)}</div>
     </div>
     <p style="font-size:12.5px;color:#6B7280;">Expires in ${params.otpTtlMinutes} minutes (single use). After 5 incorrect attempts, the link locks for 15 minutes.</p>`,
  );

  await sendMail({
    to: params.recipientEmail,
    subject,
    html: recipientHtml,
    text: `HERITAGE (HEOSL) OTP: ${params.otpCode}\nFile: ${params.fileName}\nValid for ${params.otpTtlMinutes} minutes.`,
  });

  // Sender copy
  const senderCopySubject = `[HEOSL] Sender Copy — OTP for "${params.fileName}" (${params.recipientEmail})`;
  const senderHtml = wrapBrandedLayout(
    senderCopySubject,
    `<h1 style="margin:0 0 12px;font-family:Georgia,serif;font-size:22px;color:#4C4C4E;">Sender Copy — Recipient Verification Code</h1>
     <p style="margin:0 0 14px;"><strong>${escapeHtml(params.recipientEmail)}</strong> verified their email for <strong>${escapeHtml(params.fileName)}</strong>. Their 6-digit OTP is:</p>
     <div style="margin:20px 0;padding:18px;background:#F4F6FB;border:2px solid #1C306F;border-radius:6px;text-align:center;font-family:'Courier New',monospace;font-size:28px;font-weight:800;letter-spacing:8px;color:#1C306F;">${escapeHtml(params.otpCode)}</div>`,
  );

  await sendMail({
    to: params.senderEmail,
    subject: senderCopySubject,
    html: senderHtml,
    text: `HERITAGE (HEOSL) Sender OTP Copy\nRecipient: ${params.recipientEmail}\nFile: ${params.fileName}\nOTP: ${params.otpCode}`,
  }).catch(() => undefined);
}

/**
 * Sent automatically when an Admin creates a new user account in User Management.
 */
export async function sendWelcomeUserEmail(params: {
  to: string;
  fullName: string;
  role: 'ADMIN' | 'USER';
  portalUrl: string;
  resetUrl: string;
}) {
  const roleLabel = params.role === 'ADMIN' ? 'Admin' : 'User';
  const subject = '[HEOSL] You have been granted access to HERITAGE Secure File Sharing';
  const html = wrapBrandedLayout(
    subject,
    `<h1 style="margin:0 0 12px;font-family:Georgia,serif;font-size:22px;color:#4C4C4E;">Welcome to HERITAGE (HEOSL) File Sharing</h1>
     <p style="margin:0 0 14px;">Hello <strong>${escapeHtml(params.fullName)}</strong>,</p>
     <p style="margin:0 0 14px;">You have been granted <strong>${roleLabel}</strong> access to the <strong>HERITAGE (HEOSL) Secure File-Sharing Portal</strong> by your administrator.</p>
     <div style="margin:16px 0;padding:14px 16px;background:#F4F6FB;border:1px solid #DCE2F0;border-radius:5px;font-size:13px;line-height:1.7;">
       <div><strong>Account Email:</strong> ${escapeHtml(params.to)}</div>
       <div><strong>Assigned Role:</strong> ${roleLabel}</div>
       <div><strong>Portal Link:</strong> <a href="${escapeHtml(params.portalUrl)}" style="color:#1C306F;">${escapeHtml(params.portalUrl)}</a></div>
     </div>
     <p style="margin:14px 0;">Because your account was created with a temporary password, please click the button below to set your own permanent password before signing in:</p>
     <div style="text-align:center;margin:24px 0;">
       <a href="${escapeHtml(params.resetUrl)}" style="display:inline-block;background:#1C306F;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:14px;padding:13px 28px;border-radius:5px;">Set My Password</a>
     </div>
     <p style="font-size:12px;color:#6B7280;word-break:break-all;">This single-use link is valid for 24 hours. Direct link:<br/><a href="${escapeHtml(params.resetUrl)}" style="color:#1C306F;">${escapeHtml(params.resetUrl)}</a></p>`,
  );
  const text = `Hello ${params.fullName},\n\nYou have been granted ${roleLabel} access to the HERITAGE (HEOSL) Secure File-Sharing Portal.\n\nAccount Email: ${params.to}\nPortal URL: ${params.portalUrl}\n\nSet your permanent password using this single-use link (valid 24 hours):\n${params.resetUrl}`;
  await sendMail({ to: params.to, subject, html, text });
}

/**
 * Sent when a registered user submits Forgot Password on the login page.
 */
export async function sendForgotPasswordEmail(params: {
  to: string;
  fullName: string;
  resetUrl: string;
}) {
  const subject = '[HEOSL] Reset your HERITAGE File Sharing password';
  const html = wrapBrandedLayout(
    subject,
    `<h1 style="margin:0 0 12px;font-family:Georgia,serif;font-size:22px;color:#4C4C4E;">Password Reset Request</h1>
     <p style="margin:0 0 14px;">Hello <strong>${escapeHtml(params.fullName)}</strong>,</p>
     <p style="margin:0 0 14px;">We received a request to reset the password for your HERITAGE (HEOSL) File Sharing account (<strong>${escapeHtml(params.to)}</strong>).</p>
     <div style="text-align:center;margin:24px 0;">
       <a href="${escapeHtml(params.resetUrl)}" style="display:inline-block;background:#1C306F;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:14px;padding:13px 28px;border-radius:5px;">Reset Password</a>
     </div>
     <p style="font-size:12.5px;color:#6B7280;">This single-use reset link expires in <strong>30 minutes</strong>. If you did not request a password reset, you can safely ignore this email.</p>
     <p style="font-size:12px;color:#6B7280;word-break:break-all;">Direct link: <a href="${escapeHtml(params.resetUrl)}" style="color:#1C306F;">${escapeHtml(params.resetUrl)}</a></p>`,
  );
  const text = `Hello ${params.fullName},\n\nReset your HERITAGE (HEOSL) File Sharing password using this single-use link (valid 30 minutes):\n${params.resetUrl}\n\nIf you did not request this, please ignore this email.`;
  await sendMail({ to: params.to, subject, html, text });
}
