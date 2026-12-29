'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { formatCount } from '@crm/core/shared';
import { countPeopleAction } from '@/server/shell-actions';
import { cleanPeopleQuery, peopleHref } from '@/lib/people-query';
import {
  RULE_CHOICES,
  RULE_FIELDS,
  TOUCH_WORDS,
  blankCustomRule,
  blankRule,
  customOps,
  customValue,
  encodeRules,
  needsValue,
  opsOf,
  shapeOf,
  touchValue,
  type PeopleRules,
  type Rule,
  type RuleCustomField,
  type RuleField,
  type RuleNames,
  type RuleOp,
} from '@/lib/people-rules';
import { buttonClass, inputClass, linkButtonClass } from './ui';

const inline = inputClass
  .replace('block w-full', 'inline-block')
  .replace('px-3 py-2', 'px-2.5 py-1.5');
const select = `${inline} max-w-full`;

const START: PeopleRules = { match: 'all', groups: [[blankRule('city')]] };

/**
 * The and/or builder on the People page. It counts matches as you go; Show
 * puts the rules in the address, where "Save as a smart list" picks them up.
 */
export function RulesBuilder({
  query,
  rules: applied,
  names,
  cities,
  listId,
  defaultOpen = false,
}: {
  /** The page's current filters; the rules go on top of them. */
  query: string;
  rules: PeopleRules | null;
  names: RuleNames;
  cities: string[];
  /** The smart list being changed, if one is. */
  listId?: string;
  defaultOpen?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(defaultOpen);
  const [rules, setRules] = useState(applied ?? START);
  const [count, setCount] = useState<number | null>(null);
  const cityList = useId();
  const seq = useRef(0);

  const next = cleanPeopleQuery({
    ...Object.fromEntries(new URLSearchParams(query)),
    rules: encodeRules(rules),
  });

  useEffect(() => {
    if (!open) return;
    const n = ++seq.current;
    const t = setTimeout(async () => {
      try {
        const found = await countPeopleAction(next);
        if (n === seq.current) setCount(found);
      } catch {
        if (n === seq.current) setCount(null);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [open, next]);

  if (!open) {
    return (
      <button type="button" className={linkButtonClass} onClick={() => setOpen(true)}>
        {applied ? 'Edit rules' : '+ And/or rules'}
      </button>
    );
  }

  const setGroup = (g: number, group: Rule[]) =>
    setRules((r) => ({
      ...r,
      groups: r.groups.map((x, i) => (i === g ? group : x)).filter((x) => x.length),
    }));
  const inner = rules.match === 'all' ? 'or' : 'and';
  const outer = rules.match === 'all' ? 'and' : 'or';
  const fresh = (field: RuleField, customId?: string) => {
    const custom = names.fields.find((f) => f.id === customId);
    return custom
      ? blankCustomRule(custom)
      : blankRule(field === 'custom' ? 'city' : field, names.circles[0]?.id, names.tags[0]?.id);
  };

  return (
    <form
      aria-label="Rules"
      className="mb-3 w-full space-y-3 rounded-2xl border border-neutral-200 bg-white p-4 text-sm shadow-card dark:border-neutral-800 dark:bg-neutral-950"
      onSubmit={(e) => {
        e.preventDefault();
        const href = peopleHref(next);
        router.push(listId ? `${href}${next ? '&' : '?'}list=${listId}` : href);
        setOpen(false);
      }}
    >
      <label className="flex flex-wrap items-center gap-2">
        Show people who match
        <select
          className={select}
          value={rules.match}
          onChange={(e) => setRules({ ...rules, match: e.target.value as PeopleRules['match'] })}
        >
          <option value="all">all of these</option>
          <option value="any">any of these</option>
        </select>
      </label>

      <datalist id={cityList}>
        {cities.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>

      {rules.groups.map((group, g) => (
        <div key={g} className="space-y-2">
          {g > 0 ? (
            <p className="text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              {outer}
            </p>
          ) : null}
          <div
            role="group"
            aria-label={`Rule ${g + 1}`}
            className="space-y-2 rounded-xl bg-neutral-100/80 p-2.5 dark:bg-neutral-900"
          >
            {group.map((rule, i) => (
              <div key={i} className="relative flex flex-wrap items-center gap-2 pr-9 sm:pr-0">
                {i > 0 ? (
                  <span className="w-7 text-neutral-600 dark:text-neutral-400">{inner}</span>
                ) : null}
                <RuleRow
                  rule={rule}
                  names={names}
                  cityList={cityList}
                  fresh={fresh}
                  onChange={(r) =>
                    setGroup(
                      g,
                      group.map((x, j) => (j === i ? r : x)),
                    )
                  }
                />
                {rules.groups.length > 1 || group.length > 1 ? (
                  <button
                    type="button"
                    aria-label="Remove this rule"
                    className="absolute right-0 top-0 flex h-9 w-9 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-200 sm:static dark:text-neutral-400 dark:hover:bg-neutral-800"
                    onClick={() =>
                      setGroup(
                        g,
                        group.filter((_, j) => j !== i),
                      )
                    }
                  >
                    ×
                  </button>
                ) : null}
              </div>
            ))}
            <button
              type="button"
              className={linkButtonClass}
              onClick={() => {
                const last = group.at(-1)!;
                setGroup(g, [...group, fresh(last.field, customValue(last.value).fieldId)]);
              }}
            >
              + {inner}…
            </button>
          </div>
        </div>
      ))}

      <button
        type="button"
        className={linkButtonClass}
        onClick={() => setRules({ ...rules, groups: [...rules.groups, [fresh('touch')]] })}
      >
        + {outer}…
      </button>

      <div className="flex flex-wrap items-center gap-3 border-t border-neutral-200 pt-3 dark:border-neutral-800">
        <button className={buttonClass}>
          {count === null
            ? 'Show'
            : `Show ${formatCount(count)} ${count === 1 ? 'person' : 'people'}`}
        </button>
        <button
          type="button"
          className={linkButtonClass}
          onClick={() => {
            setRules(applied ?? START);
            setOpen(false);
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function RuleRow({
  rule,
  names,
  cityList,
  fresh,
  onChange,
}: {
  rule: Rule;
  names: RuleNames;
  cityList: string;
  fresh: (field: RuleField, customId?: string) => Rule;
  onChange: (rule: Rule) => void;
}) {
  const shape = shapeOf(rule.field);
  const own = shape === 'custom' ? customValue(rule.value) : null;
  const ownField = names.fields.find((f) => f.id === own?.fieldId);
  const label = own ? (ownField?.name ?? 'Deleted field') : RULE_FIELDS[rule.field].label;
  const ops = own ? customOps(ownField?.kind) : opsOf(rule.field);
  const value = (v: string) => onChange({ ...rule, value: v });
  const pick = (options: [string, string][]) => (
    <select
      aria-label={label}
      className={select}
      value={rule.value}
      onChange={(e) => value(e.target.value)}
    >
      {options.map(([v, text]) => (
        <option key={v} value={v}>
          {text}
        </option>
      ))}
    </select>
  );
  const days = (n: string, set: (n: string) => void) => (
    <>
      <input
        type="number"
        min={1}
        max={3650}
        required
        aria-label="Days"
        className={`${inline} w-20`}
        value={n}
        onChange={(e) => set(e.target.value)}
      />
      days
    </>
  );
  const op = (
    <select
      aria-label={`${label}: how it compares`}
      className={select}
      value={rule.op}
      onChange={(e) => onChange({ ...rule, op: e.target.value as RuleOp })}
    >
      {Object.entries(ops).map(([k, text]) => (
        <option key={k} value={k}>
          {text}
        </option>
      ))}
    </select>
  );
  const touch = touchValue(rule.value);
  return (
    <>
      <select
        aria-label="What to look at"
        className={select}
        value={own ? `custom:${own.fieldId}` : rule.field}
        onChange={(e) => {
          const [field, customId] = e.target.value.split(':');
          onChange(fresh(field as RuleField, customId));
        }}
      >
        {Object.entries(RULE_FIELDS)
          .filter(([k]) => k !== 'custom')
          .map(([k, f]) => (
            <option key={k} value={k}>
              {f.label}
            </option>
          ))}
        {names.fields.length || own ? (
          <optgroup label={RULE_FIELDS.custom.label}>
            {names.fields.map((f) => (
              <option key={f.id} value={`custom:${f.id}`}>
                {f.name}
              </option>
            ))}
            {own && !ownField ? (
              <option value={`custom:${own.fieldId}`}>Deleted field</option>
            ) : null}
          </optgroup>
        ) : null}
      </select>
      {shape === 'touch' ? (
        <>
          <select
            aria-label="Kind of contact"
            className={select}
            value={touch.kind}
            onChange={(e) => value(`${e.target.value}:${touch.days || 60}`)}
          >
            {Object.entries(TOUCH_WORDS).map(([k, text]) => (
              <option key={k} value={k}>
                {text}
              </option>
            ))}
          </select>
          {op}
          {rule.op === 'never'
            ? null
            : days(String(touch.days || ''), (n) => value(`${touch.kind}:${n}`))}
        </>
      ) : (
        <>
          {op}
          {!needsValue(rule) ? null : own ? (
            <CustomValueInput
              label={label}
              field={ownField}
              value={own.text}
              onChange={(v) => value(`${own.fieldId}:${v}`)}
            />
          ) : shape === 'words' ? (
            <input
              required
              aria-label={label}
              className={`${inline} w-44`}
              value={rule.value}
              maxLength={100}
              list={rule.field === 'city' ? cityList : undefined}
              onChange={(e) => value(e.target.value)}
            />
          ) : shape === 'circle' ? (
            pick([
              ...names.circles.map((c): [string, string] => [c.id, c.name]),
              ['none', 'No circle'],
            ])
          ) : shape === 'tag' ? (
            names.tags.length ? (
              pick(names.tags.map((t) => [t.id, t.name]))
            ) : (
              <span className="text-neutral-500">No tags yet</span>
            )
          ) : shape === 'choice' ? (
            pick(Object.entries(RULE_CHOICES[rule.field] ?? {}))
          ) : (
            days(rule.value, value)
          )}
          {rule.field === 'added' && rule.op === 'notin' ? 'ago' : null}
        </>
      )}
    </>
  );
}

/** What to compare one of your own fields with. */
function CustomValueInput({
  label,
  field,
  value,
  onChange,
}: {
  label: string;
  field: RuleCustomField | undefined;
  value: string;
  onChange: (value: string) => void;
}) {
  if (field?.kind === 'choice' || field?.kind === 'yesno') {
    const options = field.kind === 'yesno' ? ['yes', 'no'] : field.options;
    // A choice taken off the list since stays visible, so the rule reads as it works.
    const shown = !value || options.includes(value) ? options : [...options, value];
    return (
      <select
        aria-label={label}
        className={select}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {shown.map((o) => (
          <option key={o} value={o}>
            {field.kind === 'yesno' ? (o === 'yes' ? 'Yes' : 'No') : o}
          </option>
        ))}
      </select>
    );
  }
  const type = field?.kind === 'number' ? 'number' : field?.kind === 'date' ? 'date' : 'text';
  return (
    <input
      required
      type={type}
      step={type === 'number' ? 'any' : undefined}
      aria-label={label}
      className={`${inline} ${type === 'number' ? 'w-28' : 'w-44'}`}
      value={value}
      maxLength={type === 'text' ? 100 : undefined}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
