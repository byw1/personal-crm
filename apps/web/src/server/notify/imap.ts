import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import type { MailReader } from './reply';

/**
 * The IMAP side of digest replies. Looks only at unread mail from the last
 * three days in the inbox, reads just the headers to find replies to the
 * digest, and downloads and marks read only those it acts on.
 */
export const imapReader: MailReader = async (cfg, want, handle) => {
  const client = new ImapFlow({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
    logger: false,
    socketTimeout: 60_000,
  });
  await client.connect();
  try {
    const lock = await client.getMailboxLock('INBOX');
    try {
      const since = new Date(Date.now() - 3 * 864e5);
      const uids = (await client.search({ seen: false, since }, { uid: true })) || [];
      if (!uids.length) return;
      const picked: number[] = [];
      for await (const msg of client.fetch(
        uids.slice(-200),
        { uid: true, envelope: true, headers: ['references'] },
        { uid: true },
      )) {
        const from = msg.envelope?.from?.[0]?.address ?? '';
        const refs = `${msg.envelope?.inReplyTo ?? ''} ${msg.headers?.toString('utf8') ?? ''}`;
        if (want({ from, refs })) picked.push(msg.uid);
      }
      for (const uid of picked.slice(0, 20)) {
        const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
        if (!msg || !msg.source) continue;
        const mail = await simpleParser(msg.source);
        const refs = [
          mail.inReplyTo ?? '',
          ...(Array.isArray(mail.references) ? mail.references : [mail.references ?? '']),
        ].join(' ');
        const ok = await handle({
          from: mail.from?.value?.[0]?.address ?? '',
          subject: mail.subject ?? '',
          refs,
          messageId: mail.messageId ?? '',
          text: mail.text ?? '',
        });
        if (ok) await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => client.close());
  }
};
