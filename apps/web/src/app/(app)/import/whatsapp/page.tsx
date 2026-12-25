import { WhatsAppImport } from '@/components/whatsapp-import';
import { requireUser } from '@/server/session';
import { ImportTabs } from '../import-tabs';

export const metadata = { title: 'Import WhatsApp chats' };

export default async function WhatsAppPage() {
  const user = await requireUser();
  return (
    <div className="mx-auto max-w-4xl">
      <h1 className="text-2xl font-semibold tracking-tight">Import WhatsApp chats</h1>
      <p className="mb-6 mt-1 text-sm text-neutral-500">
        Puts your past conversations on each person’s timeline. The chats are read in this browser;
        only what you choose to keep is saved, on your own machine.
      </p>
      <ImportTabs active="/import/whatsapp" />
      <WhatsAppImport ownerName={user.name} />
    </div>
  );
}
