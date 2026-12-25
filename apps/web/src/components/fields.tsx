'use client';

import { useActionState, useEffect, useState } from 'react';
import { FIELD_KINDS, FIELD_KIND_LABELS, type FieldKind } from '@crm/core/shared';
import {
  clearPersonField,
  moveFieldAction,
  saveFieldAction,
  setPersonFieldAction,
  trashFieldAction,
} from '@/server/field-actions';
import { Disclosure, ErrorText, SubmitButton } from './forms';
import { UndoButton } from './shell/toast';
import { Label, inputClass, linkButtonClass, quietButtonClass } from './ui';

/** Custom fields: on a person's page, in the edit form, and in Settings → Fields. */

export interface PersonField {
  fieldId: string;
  name: string;
  kind: FieldKind;
  options: string[];
  value: string | null;
  text: string | null;
}

/** The right input for a field's kind. */
export function FieldInput({
  field,
  name,
  defaultValue = '',
  label,
  autoFocus,
}: {
  field: { kind: FieldKind; options: string[] };
  name: string;
  defaultValue?: string;
  /** Only when nothing visible labels it. */
  label?: string;
  autoFocus?: boolean;
}) {
  const shared = { name, defaultValue, autoFocus, className: inputClass, 'aria-label': label };
  switch (field.kind) {
    case 'choice': {
      // Keep a choice that has since been taken off the list.
      const gone = defaultValue && !field.options.includes(defaultValue) ? [defaultValue] : [];
      return (
        <select {...shared}>
          <option value="">–</option>
          {[...field.options, ...gone].map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      );
    }
    case 'yesno':
      return (
        <select {...shared}>
          <option value="">–</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </select>
      );
    case 'date':
      return <input {...shared} type="date" />;
    case 'number':
      return <input {...shared} inputMode="decimal" placeholder="0" />;
    case 'link':
      return <input {...shared} inputMode="url" placeholder="example.com/page" />;
    default:
      return <input {...shared} />;
  }
}

// ─── On a person's page ───────────────────────────────────────────────────────

export function PersonFields({ personId, fields }: { personId: string; fields: PersonField[] }) {
  const [editing, setEditing] = useState<string | null>(null);
  const filled = fields.filter((f) => f.value !== null);
  const blank = fields.filter((f) => f.value === null);
  return (
    <>
      {filled.length > 0 ? (
        <ul className="mb-2 space-y-1.5 text-sm">
          {filled.map((f) =>
            editing === f.fieldId ? (
              <li key={f.fieldId}>
                <ValueForm personId={personId} field={f} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <li key={f.fieldId} className="flex items-start gap-2">
                <span className="w-20 shrink-0 break-words pt-0.5 text-xs text-neutral-500">
                  {f.name}
                </span>
                {f.kind === 'link' ? (
                  <a
                    href={f.value!}
                    target="_blank"
                    rel="noreferrer"
                    className="min-w-0 flex-1 truncate hover:underline"
                  >
                    {f.text}
                  </a>
                ) : (
                  <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{f.text}</span>
                )}
                <button
                  type="button"
                  onClick={() => setEditing(f.fieldId)}
                  aria-label={`Edit ${f.name}`}
                  className="text-xs text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
                >
                  Edit
                </button>
                <UndoButton
                  action={clearPersonField.bind(null, personId, f.fieldId)}
                  label={`Remove ${f.name}`}
                  className="-my-2 px-2 py-2 text-neutral-500 hover:text-red-600 sm:my-0 sm:px-1 sm:py-0 dark:text-neutral-400"
                >
                  ×
                </UndoButton>
              </li>
            ),
          )}
        </ul>
      ) : null}
      <Disclosure label="Add a detail">
        {(close) => <AddValueForm personId={personId} blank={blank} onDone={close} />}
      </Disclosure>
    </>
  );
}

/**
 * Runs `onDone` after a save. After one that failed, React resets the form to
 * its default values, so the inputs below are keyed to start again from what
 * was typed.
 */
function useSave(action: typeof setPersonFieldAction, onDone: () => void) {
  const [state, run] = useActionState(action, undefined);
  useEffect(() => {
    if (state?.ok) onDone();
    // Only a new result counts, not a new callback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  return { state, run };
}

function Buttons({ onCancel, save = 'Save' }: { onCancel: () => void; save?: string }) {
  return (
    <div className="flex gap-2">
      <SubmitButton>{save}</SubmitButton>
      <button type="button" onClick={onCancel} className={quietButtonClass}>
        Cancel
      </button>
    </div>
  );
}

function ValueForm({
  personId,
  field,
  onDone,
}: {
  personId: string;
  field: PersonField;
  onDone: () => void;
}) {
  const { state, run } = useSave(setPersonFieldAction, onDone);
  return (
    <form action={run} className="space-y-2">
      <input type="hidden" name="personId" value={personId} />
      <input type="hidden" name="fieldId" value={field.fieldId} />
      <Label text={field.name}>
        <FieldInput
          key={state?.values?.value}
          field={field}
          name="value"
          defaultValue={state?.values?.value ?? field.value ?? ''}
          autoFocus
        />
      </Label>
      <ErrorText state={state} />
      <Buttons onCancel={onDone} />
    </form>
  );
}

const NEW = 'new';

function AddValueForm({
  personId,
  blank,
  onDone,
}: {
  personId: string;
  blank: PersonField[];
  onDone: () => void;
}) {
  const { state, run } = useSave(setPersonFieldAction, onDone);
  const [pick, setPick] = useState(blank[0]?.fieldId ?? NEW);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<FieldKind>('text');
  const field = blank.find((f) => f.fieldId === pick);
  return (
    <form action={run} className="space-y-2">
      <input type="hidden" name="personId" value={personId} />
      <input type="hidden" name="fieldId" value={field?.fieldId ?? ''} />
      {blank.length > 0 ? (
        <select
          key={state?.error}
          defaultValue={pick}
          onChange={(e) => setPick(e.target.value)}
          className={inputClass}
          aria-label="Which detail"
        >
          {blank.map((f) => (
            <option key={f.fieldId} value={f.fieldId}>
              {f.name}
            </option>
          ))}
          <option value={NEW}>New field…</option>
        </select>
      ) : null}
      {field ? null : (
        <div className="flex gap-2">
          <input
            name="name"
            required
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Diet, shirt size…"
            aria-label="Field name"
            className={inputClass}
          />
          <KindSelect key={state?.error} value={kind} onChange={setKind} />
        </div>
      )}
      {field ? (
        <FieldInput
          key={`${pick}:${state?.values?.value}`}
          field={field}
          name="value"
          label={field.name}
          defaultValue={state?.values?.fieldId === pick ? state.values.value : ''}
        />
      ) : (
        <FieldInput
          key={`${kind}:${state?.values?.value}`}
          // A new list starts with what you type here, plus the other choices below.
          field={{ kind: kind === 'choice' ? 'text' : kind, options: [] }}
          name="value"
          label="Value"
          defaultValue={state?.values?.fieldId === '' ? state.values.value : ''}
        />
      )}
      {!field && kind === 'choice' ? (
        <input
          name="options"
          defaultValue={state?.values?.options}
          placeholder="Other choices, comma separated"
          aria-label="Other choices"
          className={inputClass}
        />
      ) : null}
      {field ? null : (
        <p className="text-xs text-neutral-500">
          A new field can be filled in for everyone, not just this person.
        </p>
      )}
      <ErrorText state={state} />
      <Buttons onCancel={onDone} save="Add" />
    </form>
  );
}

function KindSelect({
  value,
  onChange,
}: {
  value: FieldKind;
  onChange: (kind: FieldKind) => void;
}) {
  return (
    <select
      name="kind"
      defaultValue={value}
      onChange={(e) => onChange(e.target.value as FieldKind)}
      aria-label="Kind"
      className={`${inputClass} w-36 shrink-0`}
    >
      {FIELD_KINDS.map((k) => (
        <option key={k} value={k}>
          {FIELD_KIND_LABELS[k]}
        </option>
      ))}
    </select>
  );
}

// ─── Settings → Fields ────────────────────────────────────────────────────────

export interface FieldRow {
  id: string;
  name: string;
  kind: FieldKind;
  options: string[];
  people: number;
}

export function FieldsManager({ fields }: { fields: FieldRow[] }) {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <>
      {fields.length > 0 ? (
        <ul className="mb-4 divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
          {fields.map((f, i) =>
            editing === f.id ? (
              <li key={f.id} className="py-3">
                <FieldForm field={f} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                <div className="min-w-0 flex-1 basis-48">
                  <div className="break-words font-medium">{f.name}</div>
                  <div className="break-words text-xs text-neutral-500">
                    {FIELD_KIND_LABELS[f.kind]}
                    {f.kind === 'choice' ? `: ${f.options.join(', ')}` : ''} · {f.people}{' '}
                    {f.people === 1 ? 'person' : 'people'}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <MoveButton id={f.id} name={f.name} by={-1} disabled={i === 0} />
                  <MoveButton id={f.id} name={f.name} by={1} disabled={i === fields.length - 1} />
                  <button
                    type="button"
                    onClick={() => setEditing(f.id)}
                    aria-label={`Edit ${f.name}`}
                    className={linkButtonClass}
                  >
                    Edit
                  </button>
                  <UndoButton
                    action={trashFieldAction.bind(null, f.id)}
                    label={`Delete ${f.name}`}
                    className={`${linkButtonClass} hover:text-red-600`}
                  >
                    Delete
                  </UndoButton>
                </div>
              </li>
            ),
          )}
        </ul>
      ) : null}
      <Disclosure label="Add a field" defaultOpen={fields.length === 0}>
        {(close) => <FieldForm onDone={close} />}
      </Disclosure>
    </>
  );
}

function MoveButton({
  id,
  name,
  by,
  disabled,
}: {
  id: string;
  name: string;
  by: -1 | 1;
  disabled: boolean;
}) {
  return (
    <form action={moveFieldAction.bind(null, id, by)}>
      <button
        disabled={disabled}
        aria-label={`Move ${name} ${by === -1 ? 'up' : 'down'}`}
        className="px-1 text-neutral-500 hover:text-neutral-900 disabled:opacity-30 dark:text-neutral-400 dark:hover:text-neutral-100"
      >
        {by === -1 ? '↑' : '↓'}
      </button>
    </form>
  );
}

function FieldForm({ field, onDone }: { field?: FieldRow; onDone: () => void }) {
  const { state, run } = useSave(saveFieldAction, onDone);
  const [name, setName] = useState(field?.name ?? '');
  const [kind, setKind] = useState<FieldKind>(field?.kind ?? 'text');
  const [options, setOptions] = useState(field?.options.join(', ') ?? '');
  return (
    <form action={run} className="max-w-lg space-y-2">
      {field ? <input type="hidden" name="id" value={field.id} /> : null}
      <div className="flex gap-2">
        <input
          name="name"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Diet, shirt size, kids’ school…"
          aria-label="Field name"
          className={inputClass}
        />
        <KindSelect key={state?.error} value={kind} onChange={setKind} />
      </div>
      {kind === 'choice' ? (
        <Label text="Choices" hint="Comma separated, in the order to show them.">
          <textarea
            name="options"
            rows={2}
            value={options}
            onChange={(e) => setOptions(e.target.value)}
            placeholder="Vegan, Vegetarian, No nuts"
            className={inputClass}
          />
        </Label>
      ) : null}
      <ErrorText state={state} />
      <Buttons onCancel={onDone} save={field ? 'Save' : 'Add field'} />
    </form>
  );
}
