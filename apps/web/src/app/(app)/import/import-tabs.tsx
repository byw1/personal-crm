import Link from 'next/link';

const TABS = [
  { href: '/import', label: 'People and spreadsheets' },
  { href: '/import/whatsapp', label: 'WhatsApp chats' },
  { href: '/settings/google', label: 'Google, kept in sync' },
];

/** The ways to bring people and history in. */
export function ImportTabs({ active }: { active: string }) {
  return (
    <nav
      aria-label="Ways to import"
      className="mb-6 flex gap-1 overflow-x-auto border-b border-neutral-200 text-sm dark:border-neutral-800"
    >
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.href === active ? 'page' : undefined}
          className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 ${
            t.href === active
              ? 'border-neutral-900 font-medium dark:border-neutral-100'
              : 'border-transparent text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100'
          }`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
