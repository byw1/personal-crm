import { PageHeader } from '@/components/ui';
import { RulesPage } from '@/components/rules-editor';
import { db } from '@/server/db';
import { circlesJson } from '@/server/platform/data';
import { EVENT_TYPES } from '@/server/platform/events';
import { CONDITIONS_FOR, RULE_TEMPLATES, listRules } from '@/server/platform/rules';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Rules' };
export const dynamic = 'force-dynamic';

/** "When … if … then …" automations (docs/rules.md). */
export default async function Rules() {
  await requireUser();
  const rules = listRules(db()).map((r) => ({
    ...r,
    lastRunAt: r.lastRunAt?.toISOString() ?? null,
  }));
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Rules"
        subtitle="Let the CRM do the small follow-ups for you: when something happens, it tags, reminds or files people the way you would."
      />
      <RulesPage
        data={{
          rules,
          templates: RULE_TEMPLATES,
          triggers: EVENT_TYPES.filter((e) => e.type !== 'person.deleted').map((e) => ({
            type: e.type,
            label: e.label,
          })),
          conditionsFor: CONDITIONS_FOR,
          circles: circlesJson(db()).map((c) => ({ id: c.id, label: c.name })),
        }}
      />
    </div>
  );
}
