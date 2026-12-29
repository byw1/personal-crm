'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { deleteRuleAction, saveRuleAction, setRuleEnabledAction } from '@/server/platform-actions';
import type { Action, Condition, RuleInfo, RuleTemplate } from '@/server/platform/rules';
import { Section, buttonClass, inputClass, linkButtonClass, quietButtonClass } from './ui';

type Option = { id: string; label: string };

export interface RulesData {
  rules: (Omit<RuleInfo, 'lastRunAt'> & { lastRunAt: string | null })[];
  templates: RuleTemplate[];
  triggers: { type: string; label: string }[];
  conditionsFor: Record<string, Condition['kind'][]>;
  circles: Option[];
}

const CONDITION_LABELS: Record<Condition['kind'], string> = {
  hasTag: 'they have the tag',
  notTag: 'they don’t have the tag',
  inCircle: 'they’re in the circle',
  noCircle: 'they’re in no circle',
  companyContains: 'their company includes',
  touchKind: 'the touch was a',
  textContains: 'the text includes',
  tagIs: 'the new tag is',
  addedFrom: 'they were added by',
};

const ACTION_LABELS: Record<Action['kind'], string> = {
  addReminder: 'Remind me',
  addTag: 'Tag them',
  removeTag: 'Remove a tag',
  setCircle: 'Move them to a circle',
  star: 'Star them',
  setCadence: 'Check in every…',
  addTalkingPoint: 'Add something to bring up',
  notify: 'Send me a notification',
};

const TOUCH_KINDS = ['call', 'text', 'meet', 'video', 'email', 'social', 'other'] as const;
const TOUCH_LABELS: Record<string, string> = {
  call: 'call',
  text: 'text',
  meet: 'meeting',
  video: 'video call',
  email: 'email',
  social: 'social message',
  other: 'other touch',
};

const SOURCES: Option[] = [
  { id: 'capture', label: 'quick capture, the extension, the Shortcut or the API' },
  { id: 'import', label: 'an import' },
  { id: 'manual', label: 'typing them in' },
  { id: 'apple-contacts', label: 'Apple Contacts' },
  { id: 'google-contacts', label: 'Google Contacts' },
];

// inputClass is full width; rows here are inline, so size these to fit.
const inline = inputClass.replace('block w-full', 'inline-block');
const selectClass = `${inline} w-auto max-w-full`;

function blankCondition(kind: Condition['kind'], circles: Option[]): Condition {
  switch (kind) {
    case 'hasTag':
    case 'notTag':
    case 'tagIs':
      return { kind, tag: '' };
    case 'inCircle':
      return { kind, circleId: circles[0]?.id ?? '' };
    case 'noCircle':
      return { kind };
    case 'companyContains':
    case 'textContains':
      return { kind, text: '' };
    case 'touchKind':
      return { kind, touchKind: 'call' };
    case 'addedFrom':
      return { kind, source: 'capture' };
  }
}

function blankAction(kind: Action['kind'], circles: Option[]): Action {
  switch (kind) {
    case 'addReminder':
      return { kind, title: 'Follow up with {first}', inDays: 3 };
    case 'addTag':
    case 'removeTag':
      return { kind, tag: '' };
    case 'setCircle':
      return { kind, circleId: circles[0]?.id ?? '' };
    case 'star':
      return { kind };
    case 'setCadence':
      return { kind, days: 30 };
    case 'addTalkingPoint':
      return { kind, text: '' };
    case 'notify':
      return { kind, text: 'Say hi to {first}' };
  }
}

/** Plain-English summary of a rule, for the list. */
function describe(
  r: { trigger: string; conditions: Condition[]; actions: Action[] },
  d: RulesData,
) {
  const when = d.triggers.find((t) => t.type === r.trigger)?.label ?? r.trigger;
  const circle = (id: string) => d.circles.find((c) => c.id === id)?.label ?? 'a circle';
  const cond = r.conditions.map((c) => {
    switch (c.kind) {
      case 'hasTag':
      case 'notTag':
      case 'tagIs':
        return `${CONDITION_LABELS[c.kind]} “${c.tag}”`;
      case 'inCircle':
        return `they’re in ${circle(c.circleId)}`;
      case 'noCircle':
        return CONDITION_LABELS.noCircle;
      case 'companyContains':
      case 'textContains':
        return `${CONDITION_LABELS[c.kind]} “${c.text}”`;
      case 'touchKind':
        return `it was a ${TOUCH_LABELS[c.touchKind]}`;
      case 'addedFrom':
        return `they came from ${SOURCES.find((s) => s.id === c.source)?.label ?? c.source}`;
    }
  });
  const acts = r.actions.map((a) => {
    switch (a.kind) {
      case 'addReminder':
        return `remind me in ${a.inDays} day${a.inDays === 1 ? '' : 's'}: “${a.title}”`;
      case 'addTag':
        return `tag them “${a.tag}”`;
      case 'removeTag':
        return `remove “${a.tag}”`;
      case 'setCircle':
        return `move them to ${circle(a.circleId)}`;
      case 'star':
        return 'star them';
      case 'setCadence':
        return a.days ? `check in every ${a.days} days` : 'stop check-ins';
      case 'addTalkingPoint':
        return `bring up “${a.text}”`;
      case 'notify':
        return `notify me: “${a.text}”`;
    }
  });
  return `When ${when.toLowerCase()}${cond.length ? `, if ${cond.join(' and ')}` : ''}: ${acts.join(', then ')}.`;
}

export function RulesPage({ data }: { data: RulesData }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<{
    id: string | null;
    name: string;
    trigger: string;
    conditions: Condition[];
    actions: Action[];
  } | null>(null);

  const open = (
    id: string | null,
    r: { trigger: string; conditions: Condition[]; actions: Action[] },
    name = '',
  ) => {
    setEditing({ id, name, ...structuredClone(r) });
    setTimeout(() => document.getElementById('rule-editor')?.scrollIntoView({ block: 'start' }), 0);
  };

  return (
    <div className="space-y-6">
      {editing ? (
        <Editor
          key={editing.id ?? 'new'}
          data={data}
          initial={editing}
          onDone={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      ) : (
        <button
          type="button"
          className={buttonClass}
          onClick={() =>
            open(null, {
              trigger: 'person.created',
              conditions: [],
              actions: [blankAction('addReminder', data.circles)],
            })
          }
        >
          New rule
        </button>
      )}

      <Section title={`Your rules${data.rules.length ? ` (${data.rules.length})` : ''}`}>
        {data.rules.length ? (
          <ul className="divide-y divide-neutral-100 dark:divide-neutral-800" aria-label="Rules">
            {data.rules.map((r) => (
              <li key={r.id} className="space-y-1 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <label className="flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={r.enabled}
                      disabled={pending}
                      aria-label={`${r.name}: on`}
                      onChange={(e) =>
                        start(async () => {
                          await setRuleEnabledAction(r.id, e.target.checked);
                          router.refresh();
                        })
                      }
                    />
                    {r.name}
                  </label>
                  <div className="ml-auto flex gap-3">
                    <button
                      type="button"
                      className={linkButtonClass}
                      onClick={() => open(r.id, r, r.name)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className={linkButtonClass}
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          await deleteRuleAction(r.id);
                          router.refresh();
                        })
                      }
                    >
                      Delete
                    </button>
                  </div>
                </div>
                <p className="text-neutral-600 dark:text-neutral-400">{describe(r, data)}</p>
                <p className="text-xs text-neutral-500">
                  {r.runCount
                    ? `Ran ${r.runCount} time${r.runCount === 1 ? '' : 's'}`
                    : 'Hasn’t run yet'}
                  {r.enabled ? '' : ' · off'}
                </p>
                {r.lastError ? (
                  <p className="text-xs text-red-700 dark:text-red-400">
                    Last try failed: {r.lastError}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-neutral-500">
            No rules yet. Start from one below, or make your own.
          </p>
        )}
      </Section>

      <Section title="Start from one of these">
        <ul className="grid gap-3 sm:grid-cols-2">
          {data.templates.map((t) => (
            <li
              key={t.id}
              className="flex flex-col gap-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800"
            >
              <div className="text-sm font-medium">{t.title}</div>
              <p className="flex-1 text-xs text-neutral-500">{t.help}</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  className={quietButtonClass}
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      await saveRuleAction(null, { ...t.rule, name: t.title });
                      router.refresh();
                    })
                  }
                >
                  Turn on
                </button>
                <button
                  type="button"
                  className={linkButtonClass}
                  onClick={() => open(null, t.rule, t.title)}
                >
                  Change first
                </button>
              </div>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

function Editor({
  data,
  initial,
  onDone,
}: {
  data: RulesData;
  initial: {
    id: string | null;
    name: string;
    trigger: string;
    conditions: Condition[];
    actions: Action[];
  };
  onDone: () => void;
}) {
  const [pending, start] = useTransition();
  const [name, setName] = useState(initial.name);
  const [trigger, setTrigger] = useState(initial.trigger);
  const [conditions, setConditions] = useState<Condition[]>(initial.conditions);
  const [actions, setActions] = useState<Action[]>(initial.actions);
  const [error, setError] = useState<string | null>(null);
  const allowed = data.conditionsFor[trigger] ?? [];

  const setCond = (i: number, c: Condition) =>
    setConditions((list) => list.map((x, j) => (j === i ? c : x)));
  const setAct = (i: number, a: Action) =>
    setActions((list) => list.map((x, j) => (j === i ? a : x)));

  const circleSelect = (value: string, onChange: (v: string) => void, label: string) =>
    data.circles.length ? (
      <select
        aria-label={label}
        className={selectClass}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {data.circles.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </select>
    ) : (
      <span className="text-neutral-500">(make a circle first)</span>
    );

  const textInput = (value: string, onChange: (v: string) => void, label: string, ph = '') => (
    <input
      aria-label={label}
      className={`${inline} min-w-40 flex-1`}
      value={value}
      placeholder={ph}
      onChange={(e) => onChange(e.target.value)}
    />
  );

  const numInput = (value: number, onChange: (v: number) => void, label: string) => (
    <input
      aria-label={label}
      type="number"
      min={0}
      max={3650}
      className={`${inline} w-20`}
      value={Number.isFinite(value) ? value : 0}
      onChange={(e) => onChange(Number(e.target.value))}
    />
  );

  const conditionFields = (c: Condition, i: number) => {
    switch (c.kind) {
      case 'hasTag':
      case 'notTag':
      case 'tagIs':
        return textInput(c.tag, (tag) => setCond(i, { ...c, tag }), 'Tag', 'investor');
      case 'inCircle':
        return circleSelect(c.circleId, (circleId) => setCond(i, { ...c, circleId }), 'Circle');
      case 'noCircle':
        return null;
      case 'companyContains':
      case 'textContains':
        return textInput(c.text, (text) => setCond(i, { ...c, text }), 'Text', 'intro');
      case 'touchKind':
        return (
          <select
            aria-label="Kind of touch"
            className={selectClass}
            value={c.touchKind}
            onChange={(e) => setCond(i, { ...c, touchKind: e.target.value as typeof c.touchKind })}
          >
            {TOUCH_KINDS.map((k) => (
              <option key={k} value={k}>
                {TOUCH_LABELS[k]}
              </option>
            ))}
          </select>
        );
      case 'addedFrom':
        return (
          <select
            aria-label="Added by"
            className={selectClass}
            value={c.source}
            onChange={(e) => setCond(i, { ...c, source: e.target.value })}
          >
            {SOURCES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        );
    }
  };

  const actionFields = (a: Action, i: number) => {
    switch (a.kind) {
      case 'addReminder':
        return (
          <>
            <span>in</span>
            {numInput(a.inDays, (inDays) => setAct(i, { ...a, inDays }), 'Days from now')}
            <span>days to</span>
            {textInput(a.title, (title) => setAct(i, { ...a, title }), 'Reminder')}
          </>
        );
      case 'addTag':
      case 'removeTag':
        return textInput(a.tag, (tag) => setAct(i, { ...a, tag }), 'Tag', 'follow up');
      case 'setCircle':
        return circleSelect(a.circleId, (circleId) => setAct(i, { ...a, circleId }), 'Circle');
      case 'star':
        return null;
      case 'setCadence':
        return (
          <>
            {numInput(a.days, (days) => setAct(i, { ...a, days }), 'Days')}
            <span>days (0 = never)</span>
          </>
        );
      case 'addTalkingPoint':
      case 'notify':
        return textInput(a.text, (text) => setAct(i, { ...a, text }), 'Text');
    }
  };

  const save = () =>
    start(async () => {
      setError(null);
      const res = await saveRuleAction(initial.id, { name, trigger, conditions, actions });
      if (!res.ok) return setError(res.error);
      onDone();
    });

  return (
    <div id="rule-editor" className="scroll-mt-24">
      <Section title={initial.id ? 'Change rule' : 'New rule'}>
        <form
          className="space-y-4 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="rule-trigger" className="w-12 font-medium">
              When
            </label>
            <select
              id="rule-trigger"
              className={selectClass}
              value={trigger}
              onChange={(e) => {
                const t = e.target.value;
                setTrigger(t);
                const ok = data.conditionsFor[t] ?? [];
                setConditions((list) => list.filter((c) => ok.includes(c.kind)));
              }}
            >
              {data.triggers.map((t) => (
                <option key={t.type} value={t.type}>
                  {t.label.toLowerCase()}
                </option>
              ))}
            </select>
          </div>

          {conditions.map((c, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <span className="w-12 font-medium">{i === 0 ? 'If' : 'and'}</span>
              <span>{CONDITION_LABELS[c.kind]}</span>
              {conditionFields(c, i)}
              <button
                type="button"
                className={linkButtonClass}
                aria-label="Remove this condition"
                onClick={() => setConditions((list) => list.filter((_, j) => j !== i))}
              >
                Remove
              </button>
            </div>
          ))}
          {allowed.length ? (
            <div className="flex items-center gap-2">
              <span className="w-12" />
              <select
                aria-label="Add a condition"
                className={selectClass}
                value=""
                onChange={(e) => {
                  const k = e.target.value as Condition['kind'];
                  if (k) setConditions((list) => [...list, blankCondition(k, data.circles)]);
                }}
              >
                <option value="">+ Only if…</option>
                {allowed.map((k) => (
                  <option key={k} value={k}>
                    {CONDITION_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {actions.map((a, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <span className="w-12 font-medium">{i === 0 ? 'Then' : 'and'}</span>
              <select
                aria-label="What to do"
                className={selectClass}
                value={a.kind}
                onChange={(e) =>
                  setAct(i, blankAction(e.target.value as Action['kind'], data.circles))
                }
              >
                {(Object.keys(ACTION_LABELS) as Action['kind'][]).map((k) => (
                  <option key={k} value={k}>
                    {ACTION_LABELS[k]}
                  </option>
                ))}
              </select>
              {actionFields(a, i)}
              {actions.length > 1 ? (
                <button
                  type="button"
                  className={linkButtonClass}
                  aria-label="Remove this action"
                  onClick={() => setActions((list) => list.filter((_, j) => j !== i))}
                >
                  Remove
                </button>
              ) : null}
            </div>
          ))}
          <div className="flex items-center gap-2">
            <span className="w-12" />
            <button
              type="button"
              className={linkButtonClass}
              onClick={() => setActions((list) => [...list, blankAction('addTag', data.circles)])}
            >
              + And also…
            </button>
          </div>

          <p className="text-xs text-neutral-500">
            Write <span className="font-mono">{'{first}'}</span> or{' '}
            <span className="font-mono">{'{name}'}</span> in a reminder or note to fill in their
            name. Rules run a few seconds after the change, wherever it came from.
          </p>

          <div>
            <label htmlFor="rule-name" className="font-medium">
              Name (optional)
            </label>
            <input
              id="rule-name"
              className={`${inputClass} mt-1`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Follow up with new people"
              maxLength={120}
            />
          </div>

          {error ? (
            <p role="alert" className="text-red-700 dark:text-red-400">
              {error}
            </p>
          ) : null}
          <div className="flex gap-2">
            <button className={buttonClass} disabled={pending}>
              Save rule
            </button>
            <button type="button" className={quietButtonClass} onClick={onDone}>
              Cancel
            </button>
          </div>
        </form>
      </Section>
    </div>
  );
}
