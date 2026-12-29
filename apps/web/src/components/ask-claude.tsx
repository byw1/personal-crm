'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import type { ClaudeReach } from '@/lib/claude-reach';
import { useToast } from './shell/toast';
import { quietButtonClass } from './ui';

/** Longest prompt put in a link; longer ones are only copied. */
const MAX_LINK_CHARS = 12_000;

const isTouchDevice = () =>
  /iPhone|iPad|iPod|Android/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Plain http on the home network has no clipboard API; the old way works.
    const box = document.createElement('textarea');
    box.value = text;
    box.style.position = 'fixed';
    box.style.opacity = '0';
    document.body.append(box);
    box.select();
    const ok = document.execCommand('copy');
    box.remove();
    return ok;
  }
}

/** Open the user's own Claude with this in the box, and on the clipboard too. */
export async function openInClaude(prompt: string): Promise<string> {
  const copied = await copy(prompt);
  const q = encodeURIComponent(prompt);
  if (q.length > MAX_LINK_CHARS) {
    return copied ? 'Copied. Paste it into Claude.' : 'Couldn’t copy it. Ask Claude yourself.';
  }
  if (isTouchDevice()) window.open(`https://claude.ai/new?q=${q}`, '_blank', 'noopener');
  else window.location.href = `claude://claude.ai/new?q=${q}`;
  return copied
    ? 'Opening Claude. If nothing opens, paste it there: it’s copied.'
    : 'Opening Claude.';
}

/** Can the Claude on this device reach the CRM? (Null until the page has loaded.) */
export function useClaudeHere(reach: ClaudeReach): boolean {
  const [here, setHere] = useState(reach === 'anywhere');
  useEffect(() => setHere(reach === 'anywhere' || (!!reach && !isTouchDevice())), [reach]);
  return here;
}

/**
 * "Ask Claude" button. The CRM never calls Claude itself: this opens the
 * user's own Claude with a ready-made question, and Claude does the work
 * through the CRM's tools (MCP). Shows nothing until Claude is connected.
 */
export function AskClaude({
  reach,
  prompt,
  children,
  className = quietButtonClass,
}: {
  reach: ClaudeReach;
  prompt: string | (() => string);
  children: ReactNode;
  className?: string;
}) {
  const toast = useToast();
  if (!useClaudeHere(reach)) return null;
  return (
    <button
      type="button"
      className={className}
      onClick={() =>
        void openInClaude(typeof prompt === 'string' ? prompt : prompt()).then((message) =>
          toast.show({ message }),
        )
      }
    >
      ✨ {children}
    </button>
  );
}

/** A quiet pointer to the setup page, where a Claude button would otherwise be. */
export function ConnectClaudeHint({
  reach,
  children,
}: {
  reach: ClaudeReach;
  children: ReactNode;
}) {
  if (reach) return null;
  return (
    <Link href="/settings/claude" className="text-xs text-neutral-500 underline">
      {children}
    </Link>
  );
}
