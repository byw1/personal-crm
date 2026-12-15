'use client';

import { useActionState, useRef, useState } from 'react';
import { parsePastedContact } from '@crm/core/shared';
import Link from 'next/link';
import {
  createCompanyAction,
  createPersonAction,
  updateCompanyAction,
  updatePersonAction,
  type ActionState,
} from '@/server/actions';
import { ErrorText, SubmitButton } from './forms';
import { Label, inputClass, linkButtonClass } from './ui';

type Opt = { id: string; name: string };

const v = (state: ActionState, key: string, fallback?: string | null) =>
  state?.values?.[key] ?? fallback ?? '';

/** Values to start the form with (from /capture or a paste). */
export type NewPersonInitial = Partial<
  Record<
    | 'firstName'
    | 'lastName'
    | 'company'
    | 'title'
    | 'email'
    | 'phone'
    | 'city'
    | 'link'
    | 'howWeMet'
    | 'note',
    string
  >
>;

const FILLABLE = [
  'firstName',
  'lastName',
  'company',
  'title',
  'email',
  'phone',
  'city',
  'link',
] as const;

/**
 * Paste an email signature or a LinkedIn headline; the fields below fill in.
 * Only empty fields are filled, so nothing you typed is lost.
 */
function PasteToFill({ formRef }: { formRef: React.RefObject<HTMLFormElement | null> }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [filled, setFilled] = useState<number | null>(null);
  const fill = (value: string) => {
    const form = formRef.current;
    if (!form || !value.trim()) return;
    const got = parsePastedContact(value);
    let n = 0;
    for (const key of FILLABLE) {
      const el = form.elements.namedItem(key) as HTMLInputElement | null;
      const v = got[key];
      if (el && v && !el.value.trim()) {
        el.value = v;
        n++;
      }
    }
    setFilled(n);
  };
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={linkButtonClass}>
        Paste a signature or profile to fill this in
      </button>
    );
  }
  return (
    <div className="space-y-2 rounded-xl border border-dashed border-neutral-300 p-3 dark:border-neutral-700">
      <textarea
        autoFocus
        rows={4}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          const pasted = e.clipboardData.getData('text');
          setTimeout(() => fill(pasted), 0);
        }}
        placeholder={
          'Jane Doe\nHead of Design at Acme\njane@acme.com · +1 415 555 0134\nlinkedin.com/in/janedoe'
        }
        className={inputClass}
        aria-label="Pasted text"
      />
      <div className="flex items-center gap-3 text-sm">
        <button type="button" onClick={() => fill(text)} className={linkButtonClass}>
          Fill in the form
        </button>
        {filled !== null ? (
          <span className="text-neutral-500">
            {filled
              ? `Filled ${filled} field${filled === 1 ? '' : 's'}. Check them below.`
              : 'Nothing new to fill.'}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** Quick add: the few things you know when you've just met someone. */
export function NewPersonForm({
  circles,
  people,
  initial = {},
  source,
}: {
  circles: Opt[];
  people: Opt[];
  initial?: NewPersonInitial;
  source?: string;
}) {
  const [state, run] = useActionState(createPersonAction, undefined);
  const ref = useRef<HTMLFormElement>(null);
  const iv = (key: keyof NewPersonInitial) => v(state, key, initial[key]);
  return (
    <form
      ref={ref}
      action={run}
      className="space-y-4"
      key={state ? JSON.stringify(state.values) : 'blank'}
    >
      {source ? <input type="hidden" name="source" value={source} /> : null}
      <PasteToFill formRef={ref} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Label text="First name">
          <input
            name="firstName"
            required
            autoFocus
            defaultValue={iv('firstName')}
            className={inputClass}
          />
        </Label>
        <Label text="Last name">
          <input name="lastName" defaultValue={iv('lastName')} className={inputClass} />
        </Label>
        <Label text="Company">
          <input name="company" defaultValue={iv('company')} className={inputClass} />
        </Label>
        <Label text="Title">
          <input name="title" defaultValue={iv('title')} className={inputClass} />
        </Label>
        <Label text="Email">
          <input name="email" type="email" defaultValue={iv('email')} className={inputClass} />
        </Label>
        <Label text="Phone">
          <input name="phone" type="tel" defaultValue={iv('phone')} className={inputClass} />
        </Label>
        <Label text="LinkedIn or website">
          <input
            name="link"
            defaultValue={iv('link')}
            placeholder="linkedin.com/in/…"
            className={inputClass}
          />
        </Label>
        <Label text="City">
          <input
            name="city"
            defaultValue={iv('city')}
            placeholder="Austin"
            className={inputClass}
          />
        </Label>
        <Label text="Circle" hint="Sets how often you'll be nudged to check in.">
          <select name="circleId" defaultValue={v(state, 'circleId')} className={inputClass}>
            <option value="">None</option>
            {circles.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Label>
      </div>
      <Label text="How you met">
        <input
          name="howWeMet"
          defaultValue={iv('howWeMet')}
          placeholder="Sat next to each other at Config"
          className={inputClass}
        />
      </Label>
      {initial.note || state?.values?.note ? (
        <Label text="Note">
          <textarea name="note" rows={3} defaultValue={iv('note')} className={inputClass} />
        </Label>
      ) : null}
      {people.length > 0 ? (
        <Label text="Introduced by">
          <select
            name="introducedById"
            defaultValue={v(state, 'introducedById')}
            className={inputClass}
          >
            <option value="">Nobody</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Label>
      ) : null}
      <ErrorText state={state} />
      <div className="flex items-center gap-3">
        <SubmitButton>Add person</SubmitButton>
        <Link href="/people" className={linkButtonClass}>
          Cancel
        </Link>
      </div>
    </form>
  );
}

export interface EditablePerson {
  id: string;
  firstName: string;
  lastName: string | null;
  nickname: string | null;
  summary: string | null;
  howWeMet: string | null;
  metOn: string | null;
  introducedById: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  timeZone: string | null;
  circleId: string | null;
  cadenceDays: number | null;
  tags: string;
}

export function EditPersonForm({
  person: p,
  circles,
  people,
  timeZones,
}: {
  person: EditablePerson;
  circles: (Opt & { cadenceDays: number | null })[];
  people: Opt[];
  timeZones: string[];
}) {
  const [state, run] = useActionState(updatePersonAction, undefined);
  const cadence = p.cadenceDays === null ? '' : String(p.cadenceDays);
  return (
    <form action={run} className="space-y-8" key={state ? JSON.stringify(state.values) : 'saved'}>
      <input type="hidden" name="id" value={p.id} />
      <fieldset className="grid gap-4 sm:grid-cols-3">
        <legend className="mb-2 text-sm font-semibold">Name</legend>
        <Label text="First name">
          <input
            name="firstName"
            required
            defaultValue={v(state, 'firstName', p.firstName)}
            className={inputClass}
          />
        </Label>
        <Label text="Last name">
          <input
            name="lastName"
            defaultValue={v(state, 'lastName', p.lastName)}
            className={inputClass}
          />
        </Label>
        <Label text="Goes by">
          <input
            name="nickname"
            defaultValue={v(state, 'nickname', p.nickname)}
            className={inputClass}
          />
        </Label>
        <div className="sm:col-span-3">
          <Label
            text="Summary"
            hint="One or two lines at the top of their page: who they are to you."
          >
            <textarea
              name="summary"
              rows={2}
              defaultValue={v(state, 'summary', p.summary)}
              className={inputClass}
            />
          </Label>
        </div>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold">How you met</legend>
        <div className="sm:col-span-2">
          <Label text="The story">
            <textarea
              name="howWeMet"
              rows={2}
              defaultValue={v(state, 'howWeMet', p.howWeMet)}
              className={inputClass}
            />
          </Label>
        </div>
        <Label text="When" hint="2019, 2019-06 or 2019-06-14">
          <input
            name="metOn"
            defaultValue={v(state, 'metOn', p.metOn)}
            placeholder="2019-06"
            className={inputClass}
          />
        </Label>
        <Label text="Introduced by">
          <select
            name="introducedById"
            defaultValue={v(state, 'introducedById', p.introducedById)}
            className={inputClass}
          >
            <option value="">Nobody</option>
            {people.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </Label>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold">Where they live</legend>
        <Label text="City">
          <input name="city" defaultValue={v(state, 'city', p.city)} className={inputClass} />
        </Label>
        <Label text="State or region">
          <input name="region" defaultValue={v(state, 'region', p.region)} className={inputClass} />
        </Label>
        <Label text="Country">
          <input
            name="country"
            defaultValue={v(state, 'country', p.country)}
            className={inputClass}
          />
        </Label>
        <Label text="Time zone" hint="Shows their local time on their page.">
          <input
            name="timeZone"
            list="tz-options"
            defaultValue={v(state, 'timeZone', p.timeZone)}
            placeholder="America/Chicago"
            className={inputClass}
          />
          <datalist id="tz-options">
            {timeZones.map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
        </Label>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold">Keeping in touch</legend>
        <Label text="Circle">
          <select
            name="circleId"
            defaultValue={v(state, 'circleId', p.circleId)}
            className={inputClass}
          >
            <option value="">None</option>
            {circles.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.cadenceDays ? ` (every ${c.cadenceDays} days)` : ''}
              </option>
            ))}
          </select>
        </Label>
        <Label text="Check in every">
          <select name="cadence" defaultValue={v(state, 'cadence', cadence)} className={inputClass}>
            <option value="">Circle’s default</option>
            <option value="7">week</option>
            <option value="14">2 weeks</option>
            <option value="30">month</option>
            <option value="60">2 months</option>
            <option value="90">3 months</option>
            <option value="180">6 months</option>
            <option value="365">year</option>
            <option value="0">Never remind me</option>
            {cadence && !['7', '14', '30', '60', '90', '180', '365', '0'].includes(cadence) ? (
              <option value={cadence}>{cadence} days</option>
            ) : null}
          </select>
        </Label>
        <div className="sm:col-span-2">
          <Label text="Tags" hint="Comma separated: founder, climbing, book club">
            <input name="tags" defaultValue={v(state, 'tags', p.tags)} className={inputClass} />
          </Label>
        </div>
      </fieldset>

      <ErrorText state={state} />
      <div className="flex items-center gap-3">
        <SubmitButton>Save</SubmitButton>
        <Link href={`/people/${p.id}`} className={linkButtonClass}>
          Cancel
        </Link>
      </div>
    </form>
  );
}

export function CompanyForm({
  company,
}: {
  company?: {
    id: string;
    name: string;
    website: string | null;
    summary: string | null;
    city: string | null;
    region: string | null;
    country: string | null;
  };
}) {
  const [state, run] = useActionState(
    company ? updateCompanyAction : createCompanyAction,
    undefined,
  );
  const c = company;
  return (
    <form action={run} className="space-y-4" key={state ? JSON.stringify(state.values) : 'blank'}>
      {c ? <input type="hidden" name="id" value={c.id} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Label text="Name">
          <input
            name="name"
            required
            autoFocus={!c}
            defaultValue={v(state, 'name', c?.name)}
            className={inputClass}
          />
        </Label>
        <Label text="Website">
          <input
            name="website"
            defaultValue={v(state, 'website', c?.website)}
            placeholder="stripe.com"
            className={inputClass}
          />
        </Label>
      </div>
      <Label text="Summary">
        <textarea
          name="summary"
          rows={2}
          defaultValue={v(state, 'summary', c?.summary)}
          className={inputClass}
        />
      </Label>
      <div className="grid gap-4 sm:grid-cols-3">
        <Label text="City">
          <input name="city" defaultValue={v(state, 'city', c?.city)} className={inputClass} />
        </Label>
        <Label text="State or region">
          <input
            name="region"
            defaultValue={v(state, 'region', c?.region)}
            className={inputClass}
          />
        </Label>
        <Label text="Country">
          <input
            name="country"
            defaultValue={v(state, 'country', c?.country)}
            className={inputClass}
          />
        </Label>
      </div>
      <ErrorText state={state} />
      <div className="flex items-center gap-3">
        <SubmitButton>{c ? 'Save' : 'Add company'}</SubmitButton>
        <Link href={c ? `/companies/${c.id}` : '/companies'} className={linkButtonClass}>
          Cancel
        </Link>
      </div>
    </form>
  );
}
