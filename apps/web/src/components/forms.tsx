'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { RELATIONSHIP_KINDS, RELATIONSHIP_LABELS, currentRegion } from '@crm/core/shared';
import {
  addContactAction,
  addDateAction,
  addPositionAction,
  addRelationshipAction,
  addTalkingPointAction,
  createNoteAction,
  logTouchAction,
  updateNoteAction,
  type ActionState,
} from '@/server/actions';
import { FormDraft } from './drafts';
import { NoteFiles } from './files';
import { MentionTextarea } from './mention-textarea';
import { PersonPicker } from './person-picker';
import { buttonClass, chipClass, inputClass, linkButtonClass, quietButtonClass } from './ui';

/**
 * The small forms on the person and company pages. Each posts to a server
 * action, shows its error inline, and clears itself after a save.
 */

export function SubmitButton({
  children,
  pendingText,
  quiet,
  ...rest
}: {
  children: React.ReactNode;
  pendingText?: string;
  quiet?: boolean;
} & Pick<React.ButtonHTMLAttributes<HTMLButtonElement>, 'name' | 'value' | 'formNoValidate'>) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className={quiet ? quietButtonClass : buttonClass}
      {...rest}
    >
      {pending ? (pendingText ?? 'Saving…') : children}
    </button>
  );
}

export function ErrorText({ state }: { state: ActionState }) {
  return state?.error ? (
    <p role="alert" className="text-sm text-red-600 dark:text-red-400">
      {state.error}
    </p>
  ) : null;
}

/** useActionState plus a form ref that resets after each successful save. */
function useResettingAction(action: (s: ActionState, f: FormData) => Promise<ActionState>) {
  const [state, run, pending] = useActionState(action, undefined);
  const ref = useRef<HTMLFormElement>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (state?.ok) {
      ref.current?.reset();
      setRound((r) => r + 1);
    }
  }, [state]);
  return { state, run, pending, ref, round };
}

/** A section's "+ Add" toggle that reveals its form. */
export function Disclosure({
  label,
  children,
  defaultOpen = false,
}: {
  label: string;
  children: (close: () => void) => React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={linkButtonClass}>
        + {label}
      </button>
    );
  }
  return <div className="mt-2">{children(() => setOpen(false))}</div>;
}

// ─── Notes ────────────────────────────────────────────────────────────────────

export function NoteForm({
  personId,
  companyId,
  about,
}: {
  personId?: string;
  companyId?: string;
  /** Whose note it is, for the list of unfinished drafts. */
  about: string;
}) {
  const { state, run, ref, round } = useResettingAction(createNoteAction);
  return (
    <form ref={ref} action={run} id="note-form" className="space-y-2">
      {personId ? <input type="hidden" name="personId" value={personId} /> : null}
      {companyId ? <input type="hidden" name="companyId" value={companyId} /> : null}
      <MentionTextarea key={round} name="body" placeholder="Add a note…" />
      <FormDraft
        id={`note:${personId ?? companyId ?? 'new'}`}
        label={`Note about ${about}`}
        state={state}
      />
      <ErrorText state={state} />
      <div className="flex items-center justify-between">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <label className="flex items-center gap-2 text-sm text-neutral-600 dark:text-neutral-400">
            <input type="checkbox" name="pinned" /> Pin to the top
          </label>
          <NoteFiles state={state} />
        </div>
        <SubmitButton>Save note</SubmitButton>
      </div>
    </form>
  );
}

export function EditNoteForm({
  id,
  body,
  onDone,
}: {
  id: string;
  body: string;
  onDone: () => void;
}) {
  const [state, run] = useActionState(updateNoteAction, undefined);
  useEffect(() => {
    if (state?.ok) onDone();
  }, [state, onDone]);
  return (
    <form action={run} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      <MentionTextarea name="body" defaultValue={body} rows={5} autoFocus />
      <FormDraft id={`note:${id}`} label="An edited note" state={state} />
      <ErrorText state={state} />
      <div className="flex gap-2">
        <SubmitButton>Save</SubmitButton>
        <button type="button" data-discard-draft onClick={onDone} className={quietButtonClass}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// ─── Log a touch ──────────────────────────────────────────────────────────────

const TOUCH_KINDS = [
  ['meet', 'Met'],
  ['call', 'Called'],
  ['text', 'Texted'],
  ['video', 'Video'],
  ['email', 'Emailed'],
  ['social', 'Social'],
  ['other', 'Other'],
] as const;

/**
 * "We talked": kind, day, what about, and the talking points you got to. The
 * open talking points show here, so you see them right when you log.
 */
export function LogTouchForm({
  personId,
  firstName,
  talkingPoints,
}: {
  personId: string;
  firstName: string;
  talkingPoints: { id: string; body: string }[];
}) {
  const { state, run, ref, round } = useResettingAction(logTouchAction);
  const today = new Date().toISOString().slice(0, 10);
  const [kind, setKind] = useState('meet');
  const [withOthers, setWithOthers] = useState(false);
  return (
    <form ref={ref} action={run} className="space-y-3">
      <input type="hidden" name="personId" value={personId} />
      <input type="hidden" name="kind" value={kind} />
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="How">
        {TOUCH_KINDS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            onClick={() => setKind(k)}
            className={chipClass(kind === k)}
          >
            {label}
          </button>
        ))}
      </div>
      {talkingPoints.length > 0 ? (
        <fieldset className="rounded-md bg-amber-50 p-3 dark:bg-amber-950/30">
          <legend className="sr-only">Talked about</legend>
          <p className="mb-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
            You wanted to bring up
          </p>
          {talkingPoints.map((tp) => (
            <label key={tp.id} className="flex items-start gap-2 py-0.5 text-sm">
              <input type="checkbox" name="done" value={tp.id} className="mt-1" />
              <span>{tp.body}</span>
            </label>
          ))}
        </fieldset>
      ) : null}
      <MentionTextarea
        key={round}
        name="body"
        rows={2}
        placeholder={`What did you and ${firstName} talk about? (optional)`}
      />
      <FormDraft id={`touch:${personId}`} label={`What you and ${firstName} did`} state={state} />
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-neutral-500">On</span>
          <input
            type="date"
            name="on"
            defaultValue={today}
            max={today}
            className={`${inputClass} w-auto py-1`}
          />
        </label>
        {withOthers ? (
          <div className="w-64">
            <PersonPicker
              key={round}
              name="with"
              label="Also there"
              multiple
              exclude={personId}
              autoFocus
            />
          </div>
        ) : (
          <button type="button" className={linkButtonClass} onClick={() => setWithOthers(true)}>
            + someone else was there
          </button>
        )}
      </div>
      <ErrorText state={state} />
      {state?.ok ? <p className="text-sm text-emerald-700 dark:text-emerald-400">Logged.</p> : null}
      <SubmitButton pendingText="Logging…">Log touch</SubmitButton>
    </form>
  );
}

// ─── Talk about next time ─────────────────────────────────────────────────────

export function TalkingPointForm({ personId }: { personId: string }) {
  const { state, run, ref } = useResettingAction(addTalkingPointAction);
  return (
    <form ref={ref} action={run} className="flex gap-2">
      <input type="hidden" name="personId" value={personId} />
      <input
        name="body"
        placeholder="Ask about the new job…"
        className={inputClass}
        aria-label="Talk about next time"
      />
      <SubmitButton quiet>Add</SubmitButton>
      <ErrorText state={state} />
    </form>
  );
}

// ─── Details ──────────────────────────────────────────────────────────────────

export function ContactForm({ personId, onDone }: { personId: string; onDone: () => void }) {
  const { state, run, ref } = useResettingAction(addContactAction);
  return (
    <form ref={ref} action={run} className="space-y-2">
      <input type="hidden" name="personId" value={personId} />
      <div className="flex gap-2">
        <select name="kind" className={`${inputClass} w-28`} aria-label="Kind" defaultValue="email">
          <option value="email">Email</option>
          <option value="phone">Phone</option>
          <option value="social">Social</option>
          <option value="url">Website</option>
          <option value="address">Address</option>
          <option value="other">Other</option>
        </select>
        <input
          name="value"
          required
          placeholder="sam@example.com"
          className={inputClass}
          aria-label="Value"
        />
      </div>
      <input
        name="label"
        placeholder="Label (work, home, LinkedIn…)"
        className={inputClass}
        aria-label="Label"
      />
      <ErrorText state={state} />
      <FormButtons onDone={onDone} />
    </form>
  );
}

export function PositionForm({
  personId,
  companies,
  onDone,
}: {
  personId: string;
  companies: { id: string; name: string }[];
  onDone: () => void;
}) {
  const { state, run, ref } = useResettingAction(addPositionAction);
  return (
    <form ref={ref} action={run} className="space-y-2">
      <input type="hidden" name="personId" value={personId} />
      <input
        name="company"
        required
        list="company-options"
        placeholder="Company"
        className={inputClass}
        aria-label="Company"
      />
      <datalist id="company-options">
        {companies.map((c) => (
          <option key={c.id} value={c.name} />
        ))}
      </datalist>
      <input name="title" placeholder="Title" className={inputClass} aria-label="Title" />
      <div className="flex gap-2">
        <input
          name="startedOn"
          placeholder="From (2021-03)"
          className={inputClass}
          aria-label="Started"
        />
        <input
          name="endedOn"
          placeholder="To (blank = now)"
          className={inputClass}
          aria-label="Ended"
        />
      </div>
      <ErrorText state={state} />
      <FormButtons onDone={onDone} />
    </form>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function DateForm({ personId, onDone }: { personId: string; onDone: () => void }) {
  const { state, run, ref } = useResettingAction(addDateAction);
  const [kind, setKind] = useState('birthday');
  // The order people say it in: "4 March" or "March 4".
  const dayFirst = currentRegion().dateOrder === 'dmy';
  const month = (
    <select
      key="month"
      name="month"
      required
      className={inputClass}
      aria-label="Month"
      defaultValue=""
    >
      <option value="" disabled>
        Month
      </option>
      {MONTHS.map((m, i) => (
        <option key={m} value={i + 1}>
          {m}
        </option>
      ))}
    </select>
  );
  const day = (
    <input
      key="day"
      name="day"
      type="number"
      min={1}
      max={31}
      required
      placeholder="Day"
      className={inputClass}
      aria-label="Day"
    />
  );
  return (
    <form ref={ref} action={run} className="space-y-2">
      <input type="hidden" name="personId" value={personId} />
      <div className="flex gap-2">
        <select
          name="kind"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          className={`${inputClass} w-36`}
          aria-label="Kind"
        >
          <option value="birthday">Birthday</option>
          <option value="anniversary">Anniversary</option>
          <option value="other">Other…</option>
        </select>
        {kind === 'other' ? (
          <input
            name="label"
            required
            placeholder="Kid’s birthday, work anniversary…"
            className={inputClass}
            aria-label="What"
          />
        ) : null}
      </div>
      <div className="flex gap-2">
        {dayFirst ? [day, month] : [month, day]}
        <input
          name="year"
          type="number"
          min={1900}
          max={2100}
          placeholder="Year (optional)"
          className={inputClass}
          aria-label="Year"
        />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <span className="text-neutral-500">Remind me</span>
        <select name="remind" defaultValue="0" className={`${inputClass} w-auto py-1`}>
          <option value="0">on the day</option>
          <option value="1">a day before</option>
          <option value="7">a week before</option>
          <option value="none">never</option>
        </select>
      </label>
      <ErrorText state={state} />
      <FormButtons onDone={onDone} />
    </form>
  );
}

export function RelationshipForm({
  personId,
  firstName,
  onDone,
}: {
  personId: string;
  firstName: string;
  onDone: () => void;
}) {
  const { state, run, ref, round } = useResettingAction(addRelationshipAction);
  const [inCrm, setInCrm] = useState(true);
  return (
    <form ref={ref} action={run} className="space-y-2">
      <input type="hidden" name="personId" value={personId} />
      <div className="flex items-center gap-2 text-sm">
        {inCrm ? (
          <div className="w-full">
            <PersonPicker
              key={round}
              name="relatedPersonId"
              label="Person"
              exclude={personId}
              required
            />
          </div>
        ) : (
          <input
            name="relatedName"
            required
            placeholder="Their name"
            className={inputClass}
            aria-label="Name"
          />
        )}
      </div>
      <div className="flex items-center gap-2 text-sm">
        <span className="shrink-0 text-neutral-500">is {firstName}’s</span>
        <select name="kind" className={inputClass} aria-label="Relationship" defaultValue="partner">
          {RELATIONSHIP_KINDS.map((k) => (
            <option key={k} value={k}>
              {RELATIONSHIP_LABELS[k].toLowerCase()}
            </option>
          ))}
        </select>
      </div>
      <button type="button" className={linkButtonClass} onClick={() => setInCrm(!inCrm)}>
        {inCrm ? 'They’re not in the CRM: just type a name' : 'Pick someone in the CRM instead'}
      </button>
      <ErrorText state={state} />
      <FormButtons onDone={onDone} />
    </form>
  );
}

function FormButtons({ onDone }: { onDone: () => void }) {
  return (
    <div className="flex gap-2">
      <SubmitButton>Add</SubmitButton>
      <button type="button" onClick={onDone} className={quietButtonClass}>
        Done
      </button>
    </div>
  );
}

// ─── "+ Add" wrappers, usable from server components ──────────────────────────

export function AddContact({ personId }: { personId: string }) {
  return (
    <Disclosure label="Add email, phone or link">
      {(close) => <ContactForm personId={personId} onDone={close} />}
    </Disclosure>
  );
}

export function AddPosition(props: {
  personId: string;
  companies: { id: string; name: string }[];
}) {
  return (
    <Disclosure label="Add a job">
      {(close) => <PositionForm {...props} onDone={close} />}
    </Disclosure>
  );
}

export function AddDate({ personId }: { personId: string }) {
  return (
    <Disclosure label="Add a birthday or date">
      {(close) => <DateForm personId={personId} onDone={close} />}
    </Disclosure>
  );
}

export function AddRelationship(props: { personId: string; firstName: string }) {
  return (
    <Disclosure label="Add partner, family or friend">
      {(close) => <RelationshipForm {...props} onDone={close} />}
    </Disclosure>
  );
}
