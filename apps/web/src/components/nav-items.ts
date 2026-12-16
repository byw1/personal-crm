/**
 * The app's sections, in order. The header, the phone tab bar, the command
 * palette's "Go to" group and the `g` shortcuts all read this list, so a new
 * screen (Today, Reminders…) is one entry here.
 */
export interface NavItem {
  href: string;
  label: string;
  /** Shorter label for the phone tab bar. */
  tabLabel?: string;
  /** Keyboard shortcut, e.g. `g p`. */
  shortcut?: string;
  /** Show in the phone tab bar (keep it to about four). */
  tab?: boolean;
  /** Show in the desktop header. */
  header?: boolean;
  /** Single-character icon for the tab bar. */
  icon: string;
  keywords?: string[];
}

export const NAV_ITEMS: NavItem[] = [
  {
    href: '/',
    label: 'Today',
    shortcut: 'g t',
    tab: true,
    header: true,
    icon: '☀',
    keywords: ['home', 'due', 'check in', 'review'],
  },
  {
    href: '/people',
    label: 'People',
    shortcut: 'g p',
    tab: true,
    header: true,
    icon: '☺',
    keywords: ['contacts', 'friends'],
  },
  {
    href: '/companies',
    label: 'Companies',
    shortcut: 'g c',
    tab: true,
    header: true,
    icon: '▦',
    keywords: ['organizations', 'work'],
  },
  {
    href: '/lists',
    label: 'Smart lists',
    tabLabel: 'Lists',
    shortcut: 'g l',
    tab: true,
    header: true,
    icon: '≡',
    keywords: ['saved filters', 'views'],
  },
  {
    href: '/debrief',
    label: 'Debrief',
    shortcut: 'g d',
    header: true,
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
    shortcut: 'g n',
    header: true,
    icon: '◔',
    keywords: ['stats', 'trends', 'streak', 'recap', 'year', 'drifting', 'circle health'],
  },
  {
    href: '/network',
    label: 'Network',
    shortcut: 'g w',
    header: true,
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
    shortcut: 'g m',
    icon: '✉',
    keywords: ['text', 'message', 'imessage', 'sms', 'batch', 'check in', 'swipe'],
  },
  {
    href: '/plan',
    label: 'Plan the week',
    shortcut: 'g k',
    icon: '▤',
    keywords: ['week', 'sunday', 'chief of staff', 'schedule', 'dinner', 'plan'],
  },
  {
    href: '/suggestions',
    label: 'Suggestions',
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
    shortcut: 'g w',
    icon: '↩',
    keywords: ['unreplied', 'reply', 'messages', 'texts', 'missed calls', 'inbox'],
  },
  {
    href: '/rules',
    label: 'Rules',
    shortcut: 'g r',
    icon: '⚡',
    keywords: ['automation', 'when', 'if', 'then', 'workflow', 'auto', 'trigger'],
  },
  {
    href: '/follow-ups',
    label: 'Follow-ups',
    shortcut: 'g f',
    icon: '↻',
    keywords: ['sequence', 'thank you', 'new people', 'drafts', 'met', 'after the event'],
  },
  {
    href: '/events',
    label: 'Event mode',
    shortcut: 'g e',
    icon: '◎',
    keywords: ['conference', 'meetup', 'networking', 'badge', 'rapid add', 'met people'],
  },
  {
    href: '/data',
    label: 'Import & export',
    header: true,
    icon: '⇅',
    keywords: ['import', 'export', 'vcard', 'csv', 'backup', 'capture'],
  },
  {
    href: '/settings',
    label: 'Settings',
    shortcut: 'g s',
    header: true,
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
    shortcut: 'g h',
    icon: '?',
    keywords: ['guide', 'shortcuts', 'keyboard', 'iphone', 'shortcut', 'siri', 'tour', 'how to'],
  },
  {
    href: '/trash',
    label: 'Trash',
    shortcut: 'g x',
    icon: '⌫',
    keywords: ['deleted', 'restore', 'bin'],
  },
];
