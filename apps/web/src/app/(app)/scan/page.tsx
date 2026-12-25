import { ScanFlow } from '@/components/scan-flow';
import { PageHeader } from '@/components/ui';
import { claudeReach } from '@/server/claude-reach';
import { allCircles } from '@/server/people';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Scan' };

/** Scan a business card, badge or LinkedIn screenshot into a new person. */
export default async function ScanPage() {
  await requireUser();
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Scan a card or badge"
        subtitle="Snap it, check what was read, save. Follow-ups are planned for you."
      />
      <ScanFlow claude={claudeReach()} circles={allCircles()} />
    </div>
  );
}
