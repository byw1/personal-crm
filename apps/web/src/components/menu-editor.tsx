'use client';

import { useRef, useState, useTransition } from 'react';
import { saveMenuAction } from '@/server/shell-actions';
import { DEFAULT_MENU, MAX_PINNED, PHONE_TABS, moveItem, pinnedItems } from '@/lib/menu';
import { NAV_GROUPS, NAV_ITEMS } from './nav-items';
import { NavIcon } from './brand/icons';
import { useToast } from './shell/toast';
import { Section, linkButtonClass, quietButtonClass } from './ui';

const arrow =
  'flex h-9 w-9 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 disabled:opacity-30 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100';

/**
 * Settings → Menu. Drag a row by its handle or use the arrows; every change
 * saves by itself.
 */
export function MenuEditor({ initial }: { initial: string[] }) {
  const [menu, setMenu] = useState(initial);
  const [dragging, setDragging] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const [, start] = useTransition();
  const toast = useToast();
  const list = useRef<HTMLUListElement>(null);
  const saved = useRef(initial);
  const latest = useRef(initial);

  const show = (next: string[]) => {
    latest.current = next;
    setMenu(next);
  };
  const save = (next: string[]) => {
    show(next);
    start(async () => {
      try {
        saved.current = await saveMenuAction(next);
      } catch {
        // A newer change may already be on its way; only step back if not.
        if (latest.current === next) show(saved.current);
        toast.show({ message: 'Couldn’t save the menu. Try again.' });
      }
    });
  };

  const items = pinnedItems(menu);
  const move = (href: string, by: number) => {
    const from = menu.indexOf(href);
    const next = moveItem(menu, from, from + by);
    save(next);
    setSaid(`${items[from]!.label} is now number ${next.indexOf(href) + 1} of ${next.length}.`);
  };

  const onDrag = (href: string, y: number) => {
    const rows = [...(list.current?.children ?? [])] as HTMLElement[];
    const now = latest.current;
    const from = now.indexOf(href);
    const over = rows.findIndex((r) => {
      const b = r.getBoundingClientRect();
      return y >= b.top && y <= b.bottom;
    });
    if (over >= 0 && over !== from) show(moveItem(now, from, over));
  };

  const full = menu.length >= MAX_PINNED;
  return (
    <div className="space-y-6">
      <Section
        title="In your menu"
        action={
          menu.join() !== DEFAULT_MENU.join() ? (
            <button type="button" className={linkButtonClass} onClick={() => save(DEFAULT_MENU)}>
              Reset
            </button>
          ) : null
        }
      >
        <ul ref={list} aria-label="In your menu" className="-my-2">
          {items.map((n, i) => (
            <li
              key={n.href}
              className={`flex items-center gap-2 rounded-lg py-1 ${
                dragging === n.href ? 'bg-neutral-100 dark:bg-neutral-800' : ''
              }`}
            >
              <span
                aria-hidden
                title="Drag to reorder"
                className="flex h-9 w-7 cursor-grab touch-none select-none items-center justify-center text-neutral-500 active:cursor-grabbing"
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.preventDefault();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDragging(n.href);
                }}
                onPointerMove={(e) => {
                  if (dragging === n.href) onDrag(n.href, e.clientY);
                }}
                onLostPointerCapture={() => {
                  setDragging(null);
                  if (latest.current.join() !== saved.current.join()) save(latest.current);
                }}
              >
                ⠿
              </span>
              <NavIcon href={n.href} fallback={n.icon} className="h-[18px] w-[18px]" />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {n.label}
                {i < PHONE_TABS ? (
                  <span className="ml-2 text-xs font-normal text-neutral-500 dark:text-neutral-400">
                    Phone
                  </span>
                ) : null}
              </span>
              <button
                type="button"
                aria-label={`Move ${n.label} up`}
                disabled={i === 0}
                className={arrow}
                onClick={() => move(n.href, -1)}
              >
                ↑
              </button>
              <button
                type="button"
                aria-label={`Move ${n.label} down`}
                disabled={i === items.length - 1}
                className={arrow}
                onClick={() => move(n.href, 1)}
              >
                ↓
              </button>
              <button
                type="button"
                aria-label={`Remove ${n.label} from the menu`}
                disabled={items.length === 1}
                className={arrow}
                onClick={() => save(menu.filter((h) => h !== n.href))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs text-neutral-500 dark:text-neutral-400">
          The first {PHONE_TABS} are the tabs on your phone. On a narrow window, the last ones move
          under More.
        </p>
        <span className="sr-only" aria-live="polite">
          {said}
        </span>
      </Section>

      <Section title="Under More">
        <div className="space-y-4">
          {NAV_GROUPS.map((g) => {
            const rest = NAV_ITEMS.filter((n) => n.group === g.id && !menu.includes(n.href));
            if (!rest.length) return null;
            return (
              <div key={g.id}>
                <h3 className="mb-2 text-xs font-medium text-neutral-500 dark:text-neutral-400">
                  {g.label}
                </h3>
                <div className="flex flex-wrap gap-2">
                  {rest.map((n) => (
                    <button
                      key={n.href}
                      type="button"
                      disabled={full}
                      aria-label={`Add ${n.label} to the menu`}
                      className={quietButtonClass}
                      onClick={() => save([...menu, n.href])}
                    >
                      <span aria-hidden>+</span> {n.label}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        {full ? (
          <p className="mt-4 text-xs text-neutral-500 dark:text-neutral-400">
            The menu is full. Remove one to add another.
          </p>
        ) : null}
      </Section>
    </div>
  );
}
