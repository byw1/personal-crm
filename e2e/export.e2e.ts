import { expect, test } from '@playwright/test';
import { addPerson, uniqueName } from './helpers';

test('export everything as JSON, CSV and vCard', async ({ page }) => {
  const name = uniqueName('Sophie');
  await addPerson(page, name, { email: 'sophie@example.com' });
  await page.getByRole('textbox', { name: 'Add a note…' }).fill('Exported note text');
  await page.getByRole('button', { name: 'Save note' }).click();
  await expect(page.getByText('Exported note text')).toBeVisible();

  await page.goto('/data');
  for (const [label, check] of [
    [
      'Everything (JSON)',
      (s: string) => {
        const data = JSON.parse(s);
        expect(JSON.stringify(data)).toContain(name.last);
        expect(JSON.stringify(data)).toContain('Exported note text');
      },
    ],
    [
      'People (CSV)',
      (s: string) => {
        expect(s.split('\n')[0]).toMatch(/name/i);
        expect(s).toContain(name.last);
        expect(s).toContain('sophie@example.com');
      },
    ],
    [
      'Contacts (vCard)',
      (s: string) => {
        expect(s).toContain('BEGIN:VCARD');
        expect(s).toContain(name.last);
      },
    ],
  ] as const) {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: label }).click(),
    ]);
    const file = await download.path();
    const { readFileSync } = await import('node:fs');
    check(readFileSync(file, 'utf8'));
  }
});
