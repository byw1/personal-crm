import { NAV_ITEMS } from '../nav-items';
import { logout } from '@/server/auth-actions';
import type { Command } from './types';

/**
 * Commands available on every page. To add one from another part of the app,
 * append it here, or register it where it lives with `useRegisterCommands`.
 */
export const GLOBAL_COMMANDS: Command[] = [
  ...NAV_ITEMS.map((n, i): Command => ({
    id: `go:${n.href}`,
    title: n.label,
    group: 'Go to',
    href: n.href,
    shortcut: n.shortcut,
    keywords: n.keywords,
    order: i,
  })),
  {
    id: 'create:person',
    title: 'New person',
    group: 'Create',
    href: '/people/new',
    shortcut: 'c',
    keywords: ['add', 'contact', 'create'],
  },
  {
    id: 'create:scan',
    title: 'Scan a card, badge or screenshot',
    group: 'Create',
    href: '/scan',
    keywords: ['camera', 'photo', 'business card', 'badge', 'linkedin', 'qr', 'ocr', 'add'],
  },
  {
    id: 'create:company',
    title: 'New company',
    group: 'Create',
    href: '/companies/new',
    keywords: ['add', 'organization', 'create'],
  },
  {
    id: 'people:due',
    title: 'Who’s due for a check-in',
    group: 'Lists',
    href: '/people?health=due',
    keywords: ['overdue', 'catch up', 'stale'],
  },
  {
    id: 'people:starred',
    title: 'Starred people',
    group: 'Lists',
    href: '/people?starred=1',
    keywords: ['favorites'],
  },
  {
    id: 'people:ask',
    title: 'Ask about your people',
    group: 'Lists',
    href: '/people/ask',
    keywords: ['ai', 'claude', 'search', 'question', 'find'],
  },
  {
    id: 'help:tour',
    title: 'Take the tour',
    group: 'Help',
    href: '/?tour=1',
    keywords: ['onboarding', 'getting started', 'intro', 'walkthrough'],
  },
  {
    id: 'help:sample',
    title: 'Sample people (load or remove)',
    group: 'Help',
    href: '/data#sample',
    keywords: ['demo', 'example', 'try', 'fake', 'test data'],
  },
  {
    id: 'account:logout',
    title: 'Sign out',
    group: 'Account',
    keywords: ['log out', 'logout'],
    run: () => logout(),
  },
];
