/**
 * Reading a mailbox, and only reading it.
 *
 * Messages are fetched by UID above a stored high-water mark, in a read-only mailbox lock; nothing
 * is flagged, moved or deleted, so the mailbox stays the record of what arrived. If the server
 * reports a different UIDVALIDITY the mailbox was rebuilt and the mark no longer means anything:
 * it restarts from zero (the items already stored are recognised by Message-ID and create nothing).
 */

import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import type { ImapConfig } from "./definitions";
import type { SourceItem } from "./pipeline";
import { htmlToText, normalizeText, senderAddress, sha256 } from "./text";

/** Most messages taken in one poll, so a large mailbox is worked through over several runs. */
export const MAX_PER_POLL = 25;
/** Largest message read. A larger one is stored as unreadable, not fetched. */
export const MAX_MESSAGE_BYTES = 2_000_000;

export interface MailboxState {
  uidValidity: string | null;
  lastUid: number;
}

export interface FetchedMail extends SourceItem {
  uid: number;
}

export interface MailboxRead {
  uidValidity: string;
  messages: FetchedMail[];
  /** The mailbox holds more above the last message returned. */
  more: boolean;
}

/** One raw message to a source item. Exposed so the reading of a message is testable alone. */
export async function toSourceItem(raw: Buffer, uid: number, uidValidity: string): Promise<FetchedMail> {
  const parsed = await simpleParser(raw);
  const text = normalizeText(
    parsed.text && parsed.text.trim() ? parsed.text : parsed.html ? htmlToText(parsed.html) : ""
  );
  const from = parsed.from?.value[0]?.address ?? null;
  const messageId = parsed.messageId?.trim();
  return {
    uid,
    sourceRef: messageId ? `msgid:${messageId}` : `uid:${uidValidity}:${uid}`,
    payloadHash: sha256(parsed.subject ?? "", text),
    sender: senderAddress(from),
    subject: parsed.subject?.slice(0, 500) ?? null,
    text,
    body: null,
  };
}

export async function readMailbox(config: ImapConfig, state: MailboxState): Promise<MailboxRead> {
  const client = new ImapFlow({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.username, pass: config.password },
    logger: false,
  });
  await client.connect();
  try {
    const lock = await client.getMailboxLock(config.mailbox, { readOnly: true });
    try {
      const mailbox = client.mailbox;
      if (!mailbox) throw new Error("The mailbox could not be opened.");
      const uidValidity = String(mailbox.uidValidity);
      const from = state.uidValidity === uidValidity ? state.lastUid : 0;

      const uids = ((await client.search({ uid: `${from + 1}:*` }, { uid: true })) || [])
        .filter((uid) => uid > from)
        .sort((a, b) => a - b);
      const batch = uids.slice(0, MAX_PER_POLL);
      const messages: FetchedMail[] = [];
      for (const uid of batch) {
        const fetched = await client.fetchOne(String(uid), { source: true, size: true }, { uid: true });
        if (!fetched) continue;
        if ((fetched.size ?? 0) > MAX_MESSAGE_BYTES || !fetched.source) {
          messages.push({
            uid,
            sourceRef: `uid:${uidValidity}:${uid}`,
            payloadHash: sha256("oversize", String(uid)),
            sender: null,
            subject: null,
            text: "",
            body: null,
          });
          continue;
        }
        messages.push(await toSourceItem(fetched.source, uid, uidValidity));
      }
      return { uidValidity, messages, more: uids.length > batch.length };
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => client.close());
  }
}
