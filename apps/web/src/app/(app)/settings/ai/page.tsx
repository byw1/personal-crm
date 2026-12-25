import { Section } from '@/components/ui';
import { AiSettingsForm } from '@/components/ai-settings';
import { db } from '@/server/db';
import { AI_FEATURES, AI_MODELS, getAiSettings } from '@/server/ai/settings';
import { requireUser } from '@/server/session';

export const metadata = { title: 'AI' };
export const dynamic = 'force-dynamic';

export default async function AiSettingsPage() {
  await requireUser();
  const s = getAiSettings(db());
  return (
    <div className="space-y-6">
      <Section title="AI assist">
        <p className="mb-4 max-w-2xl text-sm text-neutral-600 dark:text-neutral-400">
          Optional help from Claude: reading quick captures, catching you up on someone, suggesting
          what to talk about, drafting check-in texts and answering questions like “founders in
          Austin I haven’t talked to in 3 months”. It’s off until you turn it on and paste your own
          Anthropic API key. Your data stays on this Mac; only what a feature needs (that person’s
          notes, or your question and the names of your tags, circles, cities and companies) is sent
          to Anthropic, and only when you use the feature.
        </p>
        <AiSettingsForm
          initial={s}
          models={AI_MODELS.map((m) => ({ id: m.id, label: m.label }))}
          features={AI_FEATURES.map((f) => ({ id: f.id, label: f.label, help: f.help }))}
        />
      </Section>
      <Section title="Getting a key">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-neutral-600 dark:text-neutral-400">
          <li>
            Sign in at{' '}
            <a
              href="https://platform.claude.com/settings/keys"
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              platform.claude.com
            </a>{' '}
            (an Anthropic Console account, separate from claude.ai) and add some credit.
          </li>
          <li>Create an API key and paste it above. It’s stored encrypted on this Mac.</li>
          <li>You pay Anthropic per use; a brief or a draft costs a cent or two with Opus.</li>
        </ol>
      </Section>
    </div>
  );
}
