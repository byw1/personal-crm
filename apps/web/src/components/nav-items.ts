/**
 * The app's sections. The menu, the phone tab bar, the command palette's
 * "Go to" group and the `g` shortcuts all read this list, so a new screen is
 * one entry here. It shows up under More; people pin the ones they use most in
 * Settings → Menu (`lib/menu.ts` holds what's pinned).
 */
export type NavGroup = 'daily' | 'people' | 'tools' | 'app';

export interface NavItem {
  href: string;
  label: string;
  /** Which heading it sits under in the More menu. */
  group: NavGroup;
  /** Shorter label for the phone tab bar. */
  tabLabel?: string;
  /** Keyboard shortcut, e.g. `g p`. Each one can be used once (a test checks). */
  shortcut?: string;
  /** Single-character icon, for a section `brand/icons.tsx` doesn't draw. */
  icon: string;
  keywords?: string[];
}

/** Headings of the More menu, in order. */
export const NAV_GROUPS: { id: NavGroup; label: string }[] = [
  { id: 'daily', label: 'Keep in touch' },
  { id: 'people', label: 'People' },
  { id: 'tools', label: 'Tools' },
  { id: 'app', label: 'App' },
];

export const NAV_ITEMS: NavItem[] = [
  {
    href: '/',
    label: 'Today',
    group: 'daily',
    shortcut: 'g t',
    icon: '☀',
    keywords: ['home', 'due', 'check in', 'review'],
  },
  {
    href: '/people',
    label: 'People',
    group: 'people',
    shortcut: 'g p',
    icon: '☺',
    keywords: ['contacts', 'friends'],
  },
  {
    href: '/companies',
    label: 'Companies',
    group: 'people',
    shortcut: 'g c',
    icon: '▦',
    keywords: ['organizations', 'work'],
  },
  {
    href: '/lists',
    label: 'Smart lists',
    group: 'people',
    tabLabel: 'Lists',
    shortcut: 'g l',
    icon: '≡',
    keywords: ['saved filters', 'views'],
  },
  {
    href: '/debrief',
    label: 'Debrief',
    group: 'daily',
    shortcut: 'g d',
    icon: '◉',
    keywords: [
      'voice',
      'talk',
      'dictate',
      'how did it go',
      'meeting',
      'transcript',
      'notes',
      'granola',
      'zoom',
      'after dinner',
    ],
  },
  {
    href: '/insights',
    label: 'Insights',
    group: 'people',
    shortcut: 'g n',
    icon: '◔',
    keywords: ['stats', 'trends', 'streak', 'recap', 'year', 'drifting', 'circle health'],
  },
  {
    href: '/network',
    label: 'Network',
    group: 'people',
    shortcut: 'g w',
    icon: '⁂',
    keywords: [
      'graph',
      'map',
      'intro',
      'introduction',
      'warm intro',
      'travel',
      'trip',
      'city',
      'gathering',
      'dinner',
      'party',
      'gift',
      'birthday ideas',
      'occasions',
    ],
  },
  {
    href: '/send',
    label: 'Send texts',
    group: 'daily',
    shortcut: 'g m',
    icon: '✉',
    keywords: ['text', 'message', 'imessage', 'sms', 'batch', 'check in', 'swipe'],
  },
  {
    href: '/plan',
    label: 'Plan the week',
    group: 'daily',
    shortcut: 'g k',
    icon: '▤',
    keywords: ['week', 'sunday', 'chief of staff', 'schedule', 'dinner', 'plan'],
  },
  {
    href: '/suggestions',
    label: 'Suggestions',
    group: 'daily',
    shortcut: 'g i',
    icon: '✦',
    keywords: [
      'inbox',
      'apple contacts',
      'calendar',
      'meetings',
      'sync',
      'review',
      'text yourself',
    ],
  },
  {
    href: '/waiting',
    label: 'Waiting on you',
    group: 'daily',
    shortcut: 'g y',
    icon: '↩',
    keywords: ['unreplied', 'reply', 'messages', 'texts', 'missed calls', 'inbox'],
  },
  {
    href: '/rules',
    label: 'Rules',
    group: 'tools',
    shortcut: 'g r',
    icon: '⚡',
    keywords: ['automation', 'when', 'if', 'then', 'workflow', 'auto', 'trigger'],
  },
  {
    href: '/follow-ups',
    label: 'Follow-ups',
    group: 'daily',
    shortcut: 'g f',
    icon: '↻',
    keywords: ['sequence', 'thank you', 'new people', 'drafts', 'met', 'after the event'],
  },
  {
    href: '/events',
    label: 'Event mode',
    group: 'tools',
    shortcut: 'g e',
    icon: '◎',
    keywords: ['conference', 'meetup', 'networking', 'badge', 'rapid add', 'met people'],
  },
  {
    href: '/data',
    label: 'Import & export',
    group: 'tools',
    icon: '⇅',
    keywords: ['import', 'export', 'vcard', 'csv', 'backup', 'capture'],
  },
  {
    href: '/settings',
    label: 'Settings',
    group: 'app',
    shortcut: 'g s',
    icon: '⚙',
    keywords: [
      'backups',
      'access',
      'phone',
      'qr',
      'tailscale',
      'updates',
      'status',
      'logs',
      'api',
      'integrations',
      'webhooks',
      'mcp',
      'zapier',
      'n8n',
      'extension',
    ],
  },
  {
    href: '/help',
    label: 'Help',
    group: 'app',
    shortcut: 'g h',
    icon: '?',
    keywords: ['guide', 'shortcuts', 'keyboard', 'iphone', 'shortcut', 'siri', 'tour', 'how to'],
  },
  {
    href: '/trash',
    label: 'Trash',
    group: 'app',
    shortcut: 'g x',
    icon: '⌫',
    keywords: ['deleted', 'restore', 'bin'],
  },
];
