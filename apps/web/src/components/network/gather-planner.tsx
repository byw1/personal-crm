'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { GATHERING_KINDS, inviteText } from '@crm/core/shared';
import { logGatheringAction } from '@/server/network-actions';
import { useToast } from '@/components/shell/toast';
import { DraftBox } from './draft-box';
import { Label, accentButtonClass, chipClass, inputClass } from '@/components/ui';

/**
 * The invite for a planned gathering: pick what and when, copy the group
 * text, and afterwards log it for everyone in one tap.
 */
export function GatherPlanner({ people }: { people: { id: string; firstName: string }[] }) {
  const [kind, setKind] = useState<string>('dinner');
  const [when, setWhen] = useState('');
  const [where, setWhere] = useState('');
  const [pending, start] = useTransition();
  const [done, setDone] = useState<string | null>(null);
  const toast = useToast();
  const router = useRouter();
  const text = inviteText({ kind, firstNames: people.map((p) => p.firstName), when, where });

  return (
    <div className="space-y-4">
      <div
        className="flex flex-wrap gap-2"
        role="radiogroup"
        aria-label="What kind of get-together"
      >
        {GATHERING_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            onClick={() => setKind(k)}
            className={chipClass(kind === k)}
          >
            {k.charAt(0).toUpperCase() + k.slice(1)}
          </button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Label text="When" hint="Free text: “next Friday”, “Sat 14th at 7”.">
          <input value={when} onChange={(e) => setWhen(e.target.value)} className={inputClass} />
        </Label>
        <Label text="Where">
          <input value={where} onChange={(e) => setWhere(e.target.value)} className={inputClass} />
        </Label>
      </div>
      <DraftBox text={text} label="Group invite" rows={5} />
      <div className="flex flex-wrap items-center gap-3 border-t border-neutral-100 pt-4 dark:border-neutral-800">
        <button
          type="button"
          className={accentButtonClass}
          disabled={pending || !!done}
          onClick={() =>
            start(async () => {
              const r = await logGatheringAction(
                people.map((p) => p.id),
                kind,
              );
              if (r?.error) toast.show({ message: r.error });
              else {
                setDone(r?.message ?? 'Logged.');
                toast.show({ message: r?.message ?? 'Logged.' });
                router.refresh();
              }
            })
          }
        >
          {done ? 'Logged' : 'We got together: log it'}
        </button>
        <span className="text-xs text-neutral-500">
          Logs one in-person touch with everyone above, today.
        </span>
      </div>
    </div>
  );
}
