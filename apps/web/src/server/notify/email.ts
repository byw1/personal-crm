import { createTransport } from 'nodemailer';
import { BRAND } from '@crm/brand';
import type { DigestText, NotificationSettings } from '@crm/core/shared';
import { openSecret } from './settings';

export interface EmailMessage {
  subject: string;
  text: string;
  html: string;
}

/** What's missing before email can be sent, or null when it's ready. */
export function emailProblem(s: NotificationSettings['email']): string | null {
  if (!s.host) return 'Add your SMTP server.';
  if (!s.to) return 'Add the address the digest goes to.';
  if (!s.from && !s.user.includes('@')) return 'Add a From address.';
  return null;
}

export async function sendEmail(
  s: NotificationSettings['email'],
  msg: EmailMessage,
): Promise<void> {
  const problem = emailProblem(s);
  if (problem) throw new Error(problem);
  const pass = openSecret(s.passwordEnc);
  if (s.passwordEnc && pass === null) {
    throw new Error('The saved SMTP password can no longer be read. Enter it again.');
  }
  const transport = createTransport({
    host: s.host,
    port: s.port,
    secure: s.secure,
    auth: s.user ? { user: s.user, pass: pass ?? '' } : undefined,
    connectionTimeout: 20_000,
    greetingTimeout: 20_000,
    socketTimeout: 30_000,
  });
  const from = s.from || s.user;
  await transport.sendMail({
    from: from.includes('<') ? from : `"${BRAND.name}" <${from}>`,
    to: s.to,
    subject: msg.subject,
    text: msg.text,
    html: msg.html,
  });
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The digest as an email. */
export function digestEmail(d: DigestText, dayLabel: string, url: string | null): EmailMessage {
  const subject = `${d.title} · ${dayLabel}`;
  const text = [
    `${BRAND.name}, ${dayLabel}`,
    '',
    ...d.sections.flatMap((s) => [s.heading, ...s.lines.map((l) => `- ${l}`), '']),
    url ? `Open: ${url}` : '',
  ].join('\n');
  const html = `<!doctype html><html><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#171717;max-width:560px;margin:0 auto;padding:24px">
<p style="color:#737373;font-size:13px;margin:0 0 4px">${esc(BRAND.name)} · ${esc(dayLabel)}</p>
<h1 style="font-size:20px;margin:0 0 20px">${esc(d.title)}</h1>
${d.sections
  .map(
    (
      s,
    ) => `<h2 style="font-size:14px;text-transform:uppercase;letter-spacing:.04em;color:#525252;margin:20px 0 8px">${esc(s.heading)}</h2>
<ul style="padding-left:20px;margin:0">${s.lines.map((l) => `<li style="margin:4px 0">${esc(l)}</li>`).join('')}</ul>`,
  )
  .join('\n')}
${url ? `<p style="margin-top:28px"><a href="${esc(url)}" style="background:#171717;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Open ${esc(BRAND.name)}</a></p>` : ''}
<p style="color:#a3a3a3;font-size:12px;margin-top:28px">Change or turn off this email in Settings → Notifications.</p>
</body></html>`;
  return { subject, text, html };
}
