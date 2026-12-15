'use client';

import { ToastProvider } from './toast';
import { CommandsProvider } from '../commands/provider';

/** Client-side context for every signed-in page: toasts, commands, shortcuts. */
export function ShellProviders({ children }: { children: React.ReactNode }) {
  return (
    <ToastProvider>
      <CommandsProvider>{children}</CommandsProvider>
    </ToastProvider>
  );
}
