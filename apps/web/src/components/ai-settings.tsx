'use client';

import { useState, useTransition } from 'react';
import { saveAiSettingsAction, testAiKey } from '@/server/ai-actions';
import type { AiSettings } from '@/server/ai/settings';
import { buttonClass, inputClass, linkButtonClass } from './ui';

type Opt = { id: string; label: string };

export function AiSettingsForm({
  initial,
  models,
  features,
}: {
  initial: AiSettings;
  models: Opt[];
  features: (Opt & { help: string })[];
}) {
  const [s, setS] = useState(initial);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [model, setModel] = useState<string>(initial.model);
  const [key, setKey] = useState('');
  const [on, setOn] = useState<Record<string, boolean>>(initial.features);
  const [message, setMessage] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const [pending, start] = useTransition();

  const save = (opts: { removeKey?: boolean } = {}) =>
    start(async () => {
      setMessage(null);
      const res = await saveAiSettingsAction({
        enabled,
        model,
        apiKey: key || undefined,
        removeKey: opts.removeKey,
        features: on,
      });
      if (!res.ok) return setMessage({ tone: 'bad', text: res.error });
      setS(res.value);
      setKey('');
      setMessage(
        res.value.enabled && !res.value.hasKey
          ? { tone: 'bad', text: 'Saved. AI stays off until you paste an API key.' }
          : { tone: 'good', text: 'Saved.' },
      );
    });

  const test = () =>
    start(async () => {
      setMessage(null);
      const res = await testAiKey();
      setMessage(res.ok ? { tone: 'good', text: res.value } : { tone: 'bad', text: res.error });
    });

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        Use AI assist
      </label>

      <div>
        <label htmlFor="ai-key" className="text-sm font-medium">
          Anthropic API key
        </label>
        <input
          id="ai-key"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder={s.hasKey ? `Saved key ending in ${s.keyHint ?? '…'}` : 'sk-ant-…'}
          className={`${inputClass} mt-1 font-mono`}
        />
        {s.hasKey ? (
          <div className="mt-1 flex gap-3">
            <button type="button" onClick={test} disabled={pending} className={linkButtonClass}>
              Test the key
            </button>
            <button
              type="button"
              onClick={() => save({ removeKey: true })}
              disabled={pending}
              className={linkButtonClass}
            >
              Remove the key
            </button>
          </div>
        ) : null}
      </div>

      <div>
        <label htmlFor="ai-model" className="text-sm font-medium">
          Model
        </label>
        <select
          id="ai-model"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          className={`${inputClass} mt-1`}
        >
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </div>

      <fieldset>
        <legend className="text-sm font-medium">Features</legend>
        <div className="mt-2 space-y-2">
          {features.map((f) => (
            <label key={f.id} className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={on[f.id] !== false}
                onChange={(e) => setOn((o) => ({ ...o, [f.id]: e.target.checked }))}
              />
              <span>
                <span className="font-medium">{f.label}</span>
                <span className="block text-neutral-500">{f.help}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className={buttonClass}>
          {pending ? 'Saving…' : 'Save'}
        </button>
        {s.enabled && s.hasKey ? (
          <span className="text-sm text-emerald-700 dark:text-emerald-400">On</span>
        ) : (
          <span className="text-sm text-neutral-500">Off</span>
        )}
        {message ? (
          <span
            role="status"
            className={`text-sm ${message.tone === 'good' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}
          >
            {message.text}
          </span>
        ) : null}
      </div>
    </form>
  );
}
