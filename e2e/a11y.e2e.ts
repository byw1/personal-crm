import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { addPerson, uniqueName } from './helpers';

/**
 * Automated accessibility check (axe-core, WCAG 2.1 A and AA) on the main
 * pages, in light and dark. Catches missing labels, broken ARIA and text
 * that's too faint; keyboard and screen-reader flows still need a person.
 */
const PAGES = [
  '/',
  '/people',
  '/people/new',
  '/companies',
  '/lists',
  '/people?edit=1',
  '/circles',
  '/circles/suggest',
  '/waiting',
  '/suggestions',
  '/review',
  '/send',
  '/plan',
  '/data',
  '/import',
  '/import/whatsapp',
  '/trash',
  '/settings',
  '/settings/menu',
  '/settings/sign-in',
  '/settings/region',
  '/settings/sign-in/activity',
  '/settings/notifications',
  '/settings/texts',
  '/settings/backups',
  '/debrief',
  '/debrief?mode=transcript',
  '/settings/loop',
  '/settings/fields',
  '/search',
  '/search?q=axe',
  '/people/meaning',
  '/people/meaning?q=who%20is%20moving',
  '/network',
  '/network/intros?q=Axe',
  '/network/places',
  '/network/gather',
  '/network/occasions',
  '/settings/photos',
  '/settings/iphone',
  '/settings/integrations',
  '/settings/claude',
  '/rules',
  '/scan',
  '/events',
  '/follow-ups',
  '/settings/email',
  '/settings/google',
  '/email',
  '/settings/comms',
];

for (const scheme of ['light', 'dark'] as const) {
  test(`no accessibility violations (${scheme})`, async ({ page }) => {
    // One test visits every page, so its time grows with the list. The usual 45
    // seconds is for one flow, and a busy runner passes it here with nothing wrong.
    test.setTimeout(PAGES.length * 4_000);
    await page.emulateMedia({ colorScheme: scheme });
    const url = await addPerson(page, uniqueName('Axel'), { company: 'Axe Labs' });
    const person = url.replace(/^https?:\/\/[^/]+/, '');
    // Adding someone makes live sync refresh the next page a moment after it
    // opens, and Next takes the <title> out and back in as it does. Turn live
    // sync off so axe never scans in that gap.
    await page.addInitScript(() => Reflect.deleteProperty(window, 'EventSource'));
    const found: string[] = [];
    for (const path of [...PAGES, person, `${person}/edit`]) {
      await page.goto(path);
      await expect(page.getByRole('main')).toBeVisible();
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
      // Next streams the <title> in after the page body, so on a busy runner
      // axe can run before it lands and report a missing title. Wait for it.
      await expect(page).toHaveTitle(/\S/);
      // Let entrance fades finish: mid-fade text is faint and fails contrast.
      await page.evaluate(() =>
        Promise.all(
          document
            .getAnimations()
            .filter((a) => a.effect?.getTiming().iterations !== Infinity)
            .map((a) => a.finished.catch(() => undefined)),
        ),
      );
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      for (const v of violations) {
        found.push(
          `${path}: ${v.id} (${v.nodes.length}) ${v.nodes
            .slice(0, 2)
            .map((n) => n.target.join(' '))
            .join(' | ')}`,
        );
      }
    }
    expect(found).toEqual([]);
  });
}
