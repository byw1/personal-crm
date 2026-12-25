import Link from 'next/link';
import { todayIn } from '@crm/core';
import { db } from '@/server/db';
import { buildPlan, savePlan, savedPlan } from '@/server/model/plan';
import { claudeReach } from '@/server/claude-reach';
import { WeekPlanView } from '@/components/week-plan';
import { PageHeader, linkButtonClass } from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Plan the week' };

/**
 * The Sunday plan: this week's check-ins spread over the days, a text
 * drafted for each, and a dinner. Made fresh the first time it's opened in
 * a week and kept (with your edits) until approved or started over.
 */
export default async function PlanPage() {
  await requireUser();
  const d = db();
  const today = todayIn();
  let plan = savedPlan(d, today);
  if (!plan) {
    plan = buildPlan(d, new Date(), today);
    savePlan(d, plan);
  }
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Plan the week"
        subtitle="Who to reach and when, with a text ready for each. Nothing is sent until you tap Send on its day."
        actions={
          <Link href="/settings/texts" className={linkButtonClass}>
            Settings
          </Link>
        }
      />
      <WeekPlanView initial={plan} claude={claudeReach()} />
    </div>
  );
}
