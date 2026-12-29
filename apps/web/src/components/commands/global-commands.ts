import { NAV_ITEMS } from '../nav-items';
import { logout } from '@/server/auth-actions';
import { evenOutAction } from '@/server/loop-actions';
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
    id: 'search:all',
    title: 'Search everything',
    group: 'Go to',
    href: '/search',
    keywords: ['find', 'notes', 'calls', 'meetings', 'emails', 'reminders'],
    order: 60,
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
    id: 'people:meaning',
    title: 'Search notes by meaning',
    group: 'Lists',
    href: '/people/meaning',
    keywords: ['semantic', 'question', 'who was', 'find', 'notes', 'search'],
  },
  {
    id: 'loop:even-out',
    title: 'Even out check-ins over the coming days',
    group: 'Daily loop',
    run: async (ctx) => {
      ctx.toast(await evenOutAction());
      ctx.navigate('/');
    },
    keywords: ['load', 'spread', 'balance', 'too many', 'overwhelmed'],
  },
  {
    id: 'loop:cadences',
    title: 'Cadences that fit how often you really talk',
    group: 'Daily loop',
    href: '/circles#fit',
    keywords: ['adaptive', 'rhythm', 'suggest', 'cadence'],
  },
  {
    id: 'loop:cleanup',
    title: 'Clean-up: duplicates, phone formats, stale people',
    group: 'Daily loop',
    href: '/settings/loop',
    keywords: ['tidy', 'clean', 'nightly', 'duplicates', 'stale'],
  },
  {
    id: 'settings:region',
    title: 'Region, text size and spacing',
    group: 'Settings',
    href: '/settings/region',
    keywords: ['country', 'date', 'time', '24 hour', 'phone', 'week', 'font', 'compact', 'display'],
  },
  {
    id: 'network:intros',
    title: 'Find a warm intro',
    group: 'Network',
    href: '/network/intros',
    keywords: ['who knows', 'introduction', 'get me to', 'company', 'connect'],
  },
  {
    id: 'network:trip',
    title: 'Plan a trip: who to see',
    group: 'Network',
    href: '/network/places#plan',
    keywords: ['travel', 'city', 'visiting', 'map', 'places'],
  },
  {
    id: 'network:gather',
    title: 'Plan a gathering',
    group: 'Network',
    href: '/network/gather',
    keywords: ['dinner', 'party', 'drinks', 'group', 'get together', 'invite'],
  },
  {
    id: 'network:gifts',
    title: 'Gift ideas for upcoming birthdays',
    group: 'Network',
    href: '/network/occasions',
    keywords: ['present', 'birthday', 'anniversary', 'occasion'],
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
