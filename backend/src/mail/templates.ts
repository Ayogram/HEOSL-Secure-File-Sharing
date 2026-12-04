function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F4F6FB;font-family:Inter,Segoe UI,Arial,sans-serif;color:#1F2430;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#F4F6FB;padding:28px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#FFFFFF;border:1px solid #DCE2F0;border-radius:6px;overflow:hidden;">
          <!-- Navy Header with Logo & Wave Motif -->
          <tr>
            <td style="background-color:#1C306F;padding:22px 28px 16px 28px;text-align:center;">
              <div style="display:inline-block;background-color:#FFFFFF;border-radius:5px;padding:10px 16px;">
                <img src="cid:heosl-logo@heritage" alt="HERITAGE — HEOSL" width="126" style="display:block;border:0;max-width:126px;height:auto;" />
              </div>
              <p style="margin:12px 0 0 0;font-size:11px;letter-spacing:2.4px;text-transform:uppercase;color:#DCE4F7;font-weight:700;">
                HERITAGE SECURE FILE EXCHANGE
              </p>
            </td>
          </tr>
          <!-- Wave Divider Strip -->
          <tr>
            <td style="background-color:#FFFFFF;padding:0;line-height:0;">
              <svg viewBox="0 0 600 22" width="100%" height="18" xmlns="http://www.w3.org/2000/svg" style="display:block;">
                <path d="M0 7 Q20 1 40 7 T80 7 T120 7 T160 7 T200 7 T240 7 T280 7 T320 7 T360 7 T400 7 T440 7 T480 7 T520 7 T560 7 T600 7" fill="none" stroke="#1C306F" stroke-width="2.6" />
                <path d="M0 15 Q20 9 40 15 T80 15 T120 15 T160 15 T200 15 T240 15 T280 15 T320 15 T360 15 T400 15 T440 15 T480 15 T520 15 T560 15 T600 15" fill="none" stroke="#1C306F" stroke-width="2.6" />
              </svg>
            </td>
          </tr>
          <!-- Main Body -->
          <tr>
            <td style="padding:28px 32px 30px 32px;font-size:14px;line-height:1.65;color:#2E3440;">
              ${bodyHtml}
            </td>
          </tr>
          <!-- Solid Navy Footer Block with Bold White HEOSL -->
          <tr>
            <td style="background-color:#1C306F;padding:16px 24px;text-align:center;">
              <div style="font-size:18px;font-weight:800;letter-spacing:5px;color:#FFFFFF;font-family:Inter,Arial,sans-serif;">
                HEOSL
              </div>
              <div style="margin-top:4px;font-size:11px;color:#C8D3EE;">
                Heritage Energy Operational Services Limited • Self-Hosted Secure Transfer
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * EMAIL 1: Secure Download Link sent to recipient (NO OTP in this email).
 */
export function buildDownloadLinkEmail(params: {
  senderName: string;
  senderEmail: string;
  fileName: string;
  fileSizeBytes: number;
  expiresAtIso: string;
  downloadPageUrl: string;
  note?: string | null;
}) {
  const subject = `[HEOSL] ${params.senderName} shared a secure file with you`;
  const expiryFormatted = formatDateUtc(params.expiresAtIso);
  const sizeFormatted = formatBytesHuman(params.fileSizeBytes);

  const noteBlock = params.note
    ? `<div style="margin:18px 0;padding:14px 16px;background-color:#F4F6FB;border-left:4px solid #1C306F;border-radius:4px;">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:1px;color:#4C4C4E;margin-bottom:4px;">Message from Sender</div>
        <div style="font-size:14px;color:#1F2430;white-space:pre-line;">${escapeHtml(params.note)}</div>
      </div>`
    : '';

  const html = wrapBrandedLayout(
    subject,
    `
    <h1 style="margin:0 0 12px 0;font-family:Georgia,'Times New Roman',serif;font-size:22px;color:#4C4C4E;">
      A Secure File Has Been Shared With You
    </h1>
    <p style="margin:0 0 16px 0;">
      <strong>${escapeHtml(params.senderName)}</strong> (${escapeHtml(params.senderEmail)}) has sent you a protected file via the HERITAGE (HEOSL) Secure File-Sharing Portal.
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0;background-color:#F4F6FB;border:1px solid #DCE2F0;border-radius:5px;">
      <tr>
        <td style="padding:14px 18px;font-size:13px;">
          <div style="margin-bottom:6px;"><strong>File:</strong> ${escapeHtml(params.fileName)}</div>
          <div style="margin-bottom:6px;"><strong>Size:</strong> ${escapeHtml(sizeFormatted)}</div>
          <div><strong>Available Until:</strong> ${escapeHtml(expiryFormatted)}</div>
        </td>
      </tr>
    </table>
    ${noteBlock}
    <p style="margin:18px 0 8px 0;">
      For your security, open the link below and <strong>verify your email address first</strong>. Once verified, your single-use <strong>6-digit OTP verification code</strong> will be sent to your email immediately.
    </p>
    <div style="text-align:center;margin:26px 0;">
      <a href="${escapeHtml(params.downloadPageUrl)}"
         style="display:inline-block;background-color:#1C306F;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:14px;padding:13px 28px;border-radius:5px;letter-spacing:0.4px;">
        Open Secure Download Page
      </a>
    </div>
    <p style="margin:16px 0 0 0;font-size:12px;color:#6B7280;word-break:break-all;">
      If the button above does not work, copy and paste this link into your browser:<br />
      <a href="${escapeHtml(params.downloadPageUrl)}" style="color:#1C306F;">${escapeHtml(params.downloadPageUrl)}</a>
    </p>
    `,
  );

  const text = [
    'HERITAGE (HEOSL) — Secure File Shared With You',
    '================================================',
    `From: ${params.senderName} (${params.senderEmail})`,
    `File: ${params.fileName}`,
    `Size: ${sizeFormatted}`,
    `Expires: ${expiryFormatted}`,
    params.note ? `\nMessage from Sender:\n${params.note}\n` : '',
    'Your 6-digit OTP verification code is arriving in a separate email immediately after this one.',
    `\nOpen Secure Download Page:\n${params.downloadPageUrl}`,
    '\n— HERITAGE (HEOSL) Secure File Exchange',
  ].join('\n');

  return { subject, html, text };
}

/**
 * EMAIL 2: Separate 6-Digit OTP Email sent right after Email 1.
 */
export function buildRecipientOtpEmail(params: {
  senderName: string;
  fileName: string;
  otpCode: string;
  otpTtlMinutes: number;
  isResend?: boolean;
}) {
  const spacedOtp = params.otpCode.split('').join(' ');
  const subject = params.isResend
    ? `[HEOSL] Your new verification code (OTP)`
    : `[HEOSL] Your 6-digit verification code (OTP)`;

  const html = wrapBrandedLayout(
    subject,
    `
    <h1 style="margin:0 0 12px 0;font-family:Georgia,'Times New Roman',serif;font-size:22px;color:#4C4C4E;">
      One-Time Verification Code
    </h1>
    <p style="margin:0 0 16px 0;">
      Use the single-use 6-digit code below to unlock the file shared by <strong>${escapeHtml(params.senderName)}</strong>:
    </p>
    <div style="margin:24px 0;padding:22px 16px;background-color:#F4F6FB;border:2px solid #1C306F;border-radius:6px;text-align:center;">
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:2px;color:#4C4C4E;margin-bottom:10px;">
        VERIFICATION CODE
      </div>
      <div style="font-family:'Courier New',Consolas,monospace;font-size:34px;font-weight:800;letter-spacing:10px;color:#1C306F;">
        ${escapeHtml(spacedOtp)}
      </div>
    </div>
    <p style="margin:0 0 10px 0;font-size:13px;color:#4C4C4E;">
      <strong>File reference:</strong> ${escapeHtml(params.fileName)}
    </p>
    <ul style="margin:12px 0 0 18px;padding:0;font-size:13px;color:#6B7280;">
      <li>This code expires in <strong>${params.otpTtlMinutes} minutes</strong> and can only be used once.</li>
      <li>After 5 incorrect attempts, the download link is locked for 15 minutes.</li>
      <li>If you did not expect this file, you can safely ignore this email.</li>
    </ul>
    `,
  );

  const text = [
    'HERITAGE (HEOSL) — One-Time Verification Code',
    '================================================',
    `Verification Code (OTP): ${params.otpCode}`,
    `Shared by: ${params.senderName}`,
    `File reference: ${params.fileName}`,
    `Valid for: ${params.otpTtlMinutes} minutes (single use).`,
    '\n— HERITAGE (HEOSL) Secure File Exchange',
  ].join('\n');

  return { subject, html, text };
}

/**
 * SENDER OTP COPY: Sent to the sender's email with the OTP(s) generated for their recipient(s).
 */
export function buildSenderOtpCopyEmail(params: {
  fileName: string;
  expiresAtIso: string;
  otpTtlMinutes: number;
  entries: Array<{ recipientEmail: string; otpCode: string }>;
  isResend?: boolean;
}) {
  const subject = params.isResend
    ? `[HEOSL] Copy of resent OTP for "${params.fileName}"`
    : `[HEOSL] Copy of recipient OTP(s) for "${params.fileName}"`;

  const rowsHtml = params.entries
    .map(
      (e) => `<tr>
        <td style="padding:10px 14px;border-bottom:1px solid #DCE2F0;font-size:13px;color:#1F2430;">${escapeHtml(e.recipientEmail)}</td>
        <td style="padding:10px 14px;border-bottom:1px solid #DCE2F0;font-family:'Courier New',Consolas,monospace;font-size:18px;font-weight:800;letter-spacing:4px;color:#1C306F;text-align:right;">${escapeHtml(e.otpCode)}</td>
      </tr>`,
    )
    .join('');

  const html = wrapBrandedLayout(
    subject,
    `
    <h1 style="margin:0 0 12px 0;font-family:Georgia,'Times New Roman',serif;font-size:22px;color:#4C4C4E;">
      Sender Copy — Recipient Verification Code(s)
    </h1>
    <p style="margin:0 0 14px 0;">
      For your records, here ${params.entries.length === 1 ? 'is the OTP' : 'are the individual OTPs'} issued for <strong>${escapeHtml(params.fileName)}</strong> (file expires ${escapeHtml(formatDateUtc(params.expiresAtIso))}).
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0;border:1px solid #DCE2F0;border-radius:5px;border-collapse:collapse;">
      <thead>
        <tr style="background-color:#1C306F;color:#FFFFFF;">
          <th align="left" style="padding:10px 14px;font-size:12px;text-transform:uppercase;letter-spacing:1px;">Recipient</th>
          <th align="right" style="padding:10px 14px;font-size:12px;text-transform:uppercase;letter-spacing:1px;">6-Digit OTP</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>
    <p style="margin:12px 0 0 0;font-size:12px;color:#6B7280;">
      Each OTP is single-use and valid for ${params.otpTtlMinutes} minutes. Recipients also received their secure link and OTP in two separate emails.
    </p>
    `,
  );

  const text = [
    'HERITAGE (HEOSL) — Sender Copy of Recipient OTP(s)',
    '================================================',
    `File: ${params.fileName}`,
    `File Expires: ${formatDateUtc(params.expiresAtIso)}`,
    `OTP Validity: ${params.otpTtlMinutes} minutes (single use)\n`,
    ...params.entries.map((e) => `  - ${e.recipientEmail}: ${e.otpCode}`),
    '\n— HERITAGE (HEOSL) Secure File Exchange',
  ].join('\n');

  return { subject, html, text };
}

/**
 * ADMIN STORAGE QUOTA ALERT (80% / 95% / 100%).
 */
export function buildQuotaWarningEmail(params: {
  usedBytes: number;
  quotaBytes: number;
  freeBytes: number;
  usedPercent: number;
  level: 'WARNING' | 'CRITICAL';
}) {
  const subject = `[HEOSL ALERT] Storage Quota at ${params.usedPercent.toFixed(1)}% (${params.level})`;
  const html = wrapBrandedLayout(
    subject,
    `
    <h1 style="margin:0 0 12px 0;font-family:Georgia,'Times New Roman',serif;font-size:22px;color:#4C4C4E;">
      Storage Quota ${params.level === 'CRITICAL' ? 'Critical Alert' : 'Warning'}
    </h1>
    <p style="margin:0 0 16px 0;">
      The HERITAGE (HEOSL) file-sharing server has reached <strong>${params.usedPercent.toFixed(1)}%</strong> of its configured storage budget.
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0;background-color:#F4F6FB;border:1px solid #DCE2F0;border-radius:5px;">
      <tr>
        <td style="padding:14px 18px;font-size:13px;">
          <div style="margin-bottom:6px;"><strong>Used:</strong> ${formatBytesHuman(params.usedBytes)}</div>
          <div style="margin-bottom:6px;"><strong>Total Budget:</strong> ${formatBytesHuman(params.quotaBytes)}</div>
          <div><strong>Free Remaining:</strong> ${formatBytesHuman(params.freeBytes)}</div>
        </td>
      </tr>
    </table>
    <p style="margin:14px 0 0 0;font-size:13px;color:#6B7280;">
      New uploads are automatically blocked once 100% capacity is reached. Consider verifying nightly expiry cleanup or expanding the mounted disk volume and <code>STORAGE_QUOTA_BYTES</code>.
    </p>
    `,
  );

  const text = [
    `HERITAGE (HEOSL) — Storage Quota ${params.level}`,
    `Usage: ${params.usedPercent.toFixed(1)}%`,
    `Used: ${formatBytesHuman(params.usedBytes)} / ${formatBytesHuman(params.quotaBytes)}`,
    `Free: ${formatBytesHuman(params.freeBytes)}`,
  ].join('\n');

  return { subject, html, text };
}
