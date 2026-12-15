'use client';

import { useEffect, useState } from 'react';

/**
 * Light, dark or follow the system. The choice lives in localStorage and is
 * applied as a class on <html> before first paint by ThemeScript, so there is
 * no flash. With no choice saved the CSS follows prefers-color-scheme.
 */
export type ThemeChoice = 'system' | 'light' | 'dark';
const KEY = 'theme';

const apply = (t: ThemeChoice) => {
  const html = document.documentElement;
  html.classList.remove('light', 'dark');
  if (t !== 'system') html.classList.add(t);
};

/** Inline, in <head>: sets the class before the page paints. */
export function ThemeScript() {
  const js = `try{var t=localStorage.getItem('${KEY}');if(t==='light'||t==='dark')document.documentElement.classList.add(t)}catch(e){}`;
  return <script dangerouslySetInnerHTML={{ __html: js }} />;
}

export function useTheme(): [ThemeChoice, (t: ThemeChoice) => void] {
  const [theme, setTheme] = useState<ThemeChoice>('system');
  useEffect(() => {
    const t = localStorage.getItem(KEY);
    if (t === 'light' || t === 'dark') setTheme(t);
  }, []);
  return [
    theme,
    (t) => {
      setTheme(t);
      if (t === 'system') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, t);
      apply(t);
    },
  ];
}

const NEXT: Record<ThemeChoice, ThemeChoice> = { system: 'light', light: 'dark', dark: 'system' };
const LABEL: Record<ThemeChoice, string> = {
  system: 'Theme: follows your system',
  light: 'Theme: light',
  dark: 'Theme: dark',
};

/** One small button in the header that cycles system → light → dark. */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const [theme, setTheme] = useTheme();
  return (
    <button
      type="button"
      onClick={() => setTheme(NEXT[theme])}
      title={LABEL[theme]}
      aria-label={LABEL[theme]}
      className={`inline-flex h-8 w-8 items-center justify-center rounded-md text-neutral-500 transition-colors hover:bg-neutral-200/60 hover:text-neutral-900 dark:hover:bg-neutral-800 dark:hover:text-neutral-100 ${className}`}
    >
      <svg
        viewBox="0 0 20 20"
        className="h-[18px] w-[18px]"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        aria-hidden
      >
        {theme === 'light' ? (
          <>
            <circle cx="10" cy="10" r="3.5" />
            <path d="M10 2.5v1.5M10 16v1.5M2.5 10H4M16 10h1.5M4.7 4.7l1 1M14.3 14.3l1 1M4.7 15.3l1-1M14.3 5.7l1-1" />
          </>
        ) : theme === 'dark' ? (
          <path d="M16 12.2A6.5 6.5 0 0 1 7.8 4a6.5 6.5 0 1 0 8.2 8.2Z" />
        ) : (
          <>
            <circle cx="10" cy="10" r="6.5" />
            <path d="M10 3.5v13A6.5 6.5 0 0 0 10 3.5Z" fill="currentColor" />
          </>
        )}
      </svg>
    </button>
  );
}
