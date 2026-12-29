'use client';

import { useState } from 'react';
import { NewPersonForm, type NewPersonInitial } from './person-forms';
import { promptText } from '@/lib/claude-prompts';
import type { ClaudeReach } from '@/lib/claude-reach';
import { AskClaude, ConnectClaudeHint } from './ask-claude';
import { ScanButton, type ScanOutcome } from './scan';
import { accentButtonClass, linkButtonClass, quietButtonClass } from './ui';

type Opt = { id: string; name: string };

/**
 * Scan → check → save. The picture is read into the New person form; nothing
 * is saved until you press Add person.
 */
export function ScanFlow({ claude, circles }: { claude: ClaudeReach; circles: Opt[] }) {
  const [outcome, setOutcome] = useState<ScanOutcome | null>(null);
  const [n, setN] = useState(0);

  const initial: NewPersonInitial =
    outcome?.ok === true
      ? Object.fromEntries(
          Object.entries({
            firstName: outcome.reading.firstName,
            lastName: outcome.reading.lastName,
            company: outcome.reading.company,
            title: outcome.reading.title,
            email: outcome.reading.email,
            phone: outcome.reading.phone,
            link: outcome.reading.link,
            city: outcome.reading.city,
            note: outcome.reading.note,
          }).filter(([, v]) => v),
        )
      : {};

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <ScanButton
          className={outcome ? quietButtonClass : accentButtonClass}
          label={outcome ? 'Scan another' : 'Take or choose a photo'}
          onResult={(o) => {
            setOutcome(o);
            setN((x) => x + 1);
          }}
        />
        {outcome ? (
          <button type="button" className={linkButtonClass} onClick={() => setOutcome(null)}>
            Start over
          </button>
        ) : null}
      </div>

      {!outcome ? (
        <div className="space-y-2 text-sm text-neutral-500">
          <p>
            Works with conference badges, vCard codes and LinkedIn QR codes. On a Mac you can also
            paste a screenshot (⌘V) or drop a picture here.
          </p>
          <p>
            The picture stays on this device; only its QR code is read (most badges have one). For a
            printed card or screenshot, give the picture to Claude. On iPhone you can also press and
            hold the text in a photo, copy it, and use <em>Paste a signature</em>.
          </p>
          <AskClaude reach={claude} prompt={promptText('add_from_photo')}>
            Read a printed card with Claude
          </AskClaude>
          <ConnectClaudeHint reach={claude}>Connect Claude to read printed cards</ConnectClaudeHint>
        </div>
      ) : null}

      {outcome ? (
        <div className="flex flex-wrap items-start gap-4">
          {outcome.preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={outcome.preview}
              alt="The scanned picture"
              className="h-24 w-auto max-w-[10rem] rounded-lg border border-neutral-200 object-cover dark:border-neutral-700"
            />
          ) : null}
          <p
            role="status"
            className={`text-sm ${outcome.ok ? 'text-neutral-600 dark:text-neutral-300' : 'text-rose-700 dark:text-rose-400'}`}
          >
            {outcome.ok
              ? 'Read from the QR code. Check the details, then add them.'
              : `${outcome.error} You can still fill it in below.`}
          </p>
        </div>
      ) : null}

      {outcome ? (
        <NewPersonForm key={n} circles={circles} initial={initial} source="scan" followUps />
      ) : null}
    </div>
  );
}
