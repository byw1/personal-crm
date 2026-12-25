import { MenuEditor } from '@/components/menu-editor';
import { db } from '@/server/db';
import { menuSetting } from '@/server/model/menu';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Menu' };
export const dynamic = 'force-dynamic';

/** Settings → Menu: which sections are in the menu, and in what order. */
export default async function MenuSettingsPage() {
  await requireUser();
  return (
    <div className="space-y-6">
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        Keep the sections you use most in the menu. The rest stay one tap away under More and in ⌘K.
      </p>
      <MenuEditor initial={menuSetting(db())} />
    </div>
  );
}
