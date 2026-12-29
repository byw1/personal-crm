'use client';

import { useEffect, useState } from 'react';
import { Label, inputClass } from '../ui';

/**
 * Text size and spacing. Kept per device in localStorage, like the theme (a
 * phone and a desk monitor want different sizes), and put on <html> before
 * first paint by ComfortScript. globals.css and the Tailwind spacing scale
 * read the attributes, so no component has to know.
 */
const CHOICES = {
  text: {
    label: 'Text size',
    options: [
      ['small', 'Small'],
      ['', 'Standard'],
      ['large', 'Large'],
      ['larger', 'Larger'],
    ],
  },
  spacing: {
    label: 'Spacing',
    options: [
      ['compact', 'Compact'],
      ['', 'Standard'],
      ['roomy', 'Roomy'],
    ],
  },
} as const;
type Name = keyof typeof CHOICES;

/** Inline, in <head>: sets the attributes before the page paints. */
export function ComfortScript() {
  const js = `try{${(Object.keys(CHOICES) as Name[])
    .map(
      (k) =>
        `var v=localStorage.getItem('${k}');if(v)document.documentElement.setAttribute('data-${k}',v);`,
    )
    .join('')}}catch(e){}`;
  return <script dangerouslySetInnerHTML={{ __html: js }} />;
}

function Choice({ name }: { name: Name }) {
  const [value, setValue] = useState('');
  useEffect(() => setValue(localStorage.getItem(name) ?? ''), [name]);
  const { label, options } = CHOICES[name];
  return (
    <Label text={label}>
      <select
        className={inputClass}
        value={value}
        onChange={(e) => {
          const v = e.target.value;
          setValue(v);
          if (v) {
            localStorage.setItem(name, v);
            document.documentElement.setAttribute(`data-${name}`, v);
          } else {
            localStorage.removeItem(name);
            document.documentElement.removeAttribute(`data-${name}`);
          }
        }}
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </Label>
  );
}

/** Settings → Region & display. Changes show at once. */
export function ComfortSettings() {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Choice name="text" />
      <Choice name="spacing" />
    </div>
  );
}
