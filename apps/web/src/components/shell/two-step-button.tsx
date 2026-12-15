'use client';

import { useEffect, useState, useTransition } from 'react';

/**
 * For the few things that can't be undone (deleting from the trash for
 * good): the first tap arms the button and changes its text, the second tap
 * within a few seconds does it. No dialog in the way.
 */
export function TwoStepButton({
  action,
  children,
  armedText,
  className,
}: {
  action: () => Promise<void>;
  children: React.ReactNode;
  armedText: string;
  className?: string;
}) {
  const [armed, setArmed] = useState(false);
  const [pending, start] = useTransition();
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button
      type="button"
      disabled={pending}
      aria-live="polite"
      className={`${className ?? ''} ${armed ? 'font-semibold text-red-600 dark:text-red-400' : ''}`}
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        start(() => action());
      }}
    >
      {pending ? 'Deleting…' : armed ? armedText : children}
    </button>
  );
}
