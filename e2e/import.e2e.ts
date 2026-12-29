import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { addPerson, expectNoSideScroll, uniqueName } from './helpers';

const VCF = fileURLToPath(new URL('./fixtures/contacts.vcf', import.meta.url));

test('import a vCard into a circle, then importing again fills in instead of copying', async ({
  page,
}) => {
  await page.goto('/import');
  await page.locator('input[type=file]').setInputFiles(VCF);
  await expect(page.getByText('3 contacts')).toBeVisible();
  await expect(page.getByLabel('What to do with Ada')).toHaveValue('new');

  await page.getByLabel('Tag everyone in this import').fill('E2E import');
  await page.getByLabel('Put new people in a circle').selectOption({ label: 'Close' });
  await page.getByRole('button', { name: 'Import 3 people' }).click();
  await expect(page.getByText('Added 3 people.')).toBeVisible();

  await page.getByRole('link', { name: 'See them' }).click();
  for (const name of ['Ada Lovelace', 'Grace Hopper', 'Alan Turing']) {
    await expect(page.getByRole('link', { name: new RegExp(`^${name}`) })).toBeVisible();
  }

  // The person page has what the card had.
  await page.getByRole('link', { name: /^Ada Lovelace/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Ada Lovelace' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'ada@example.com' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Analytical Engines' }).first()).toBeVisible();
  await expect(page.getByLabel('Circle')).toHaveValue(/.+/);
  await expect(page.getByText(/Birthday/)).toBeVisible();

  // Same file again: everyone is matched to who's already there.
  await page.goto('/import');
  await page.locator('input[type=file]').setInputFiles(VCF);
  await expect(page.getByRole('button', { name: 'New 0' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fill in existing 3' })).toBeVisible();
});

const file = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

test('match up an Excel sheet’s columns, then import its people', async ({ page }) => {
  await page.goto('/import');
  await page.locator('input[type=file]').setInputFiles(file('people.xlsx'));
  await expect(page.getByLabel('What “Name” is')).toHaveValue('fullName');
  await expect(page.getByLabel('What “Work Email” is')).toHaveValue('email');
  await expect(page.getByLabel('What “Owner” is')).toHaveValue('skip');
  await expect(page.getByLabel('What “Favourite food” is')).toHaveValue('extra');
  await expectNoSideScroll(page);

  await page.getByLabel('What “Name” is').selectOption('skip');
  await page.getByLabel('What “Work Email” is').selectOption('skip');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('Pick which column has their name or email.')).toBeVisible();
  await page.getByLabel('What “Name” is').selectOption('fullName');
  await page.getByLabel('What “Work Email” is').selectOption('email');
  await page.getByLabel('What “Favourite food” is').selectOption('newField');
  await expect(page.getByText('Makes the field “Favourite food” (Text)')).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByText('2 contacts')).toBeVisible();
  await page.getByRole('button', { name: 'Import 2 people' }).click();
  await expect(page.getByText('Added 2 people.')).toBeVisible();
  await page.getByRole('link', { name: 'See them' }).click();
  await page.getByRole('link', { name: /^Priya Natarajan/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Priya Natarajan' })).toBeVisible();
  await expect(page.getByText('Favourite food', { exact: true })).toBeVisible();
  await expect(page.getByText('Dosa', { exact: true })).toBeVisible();
  await expect(page.getByText('Last in touch, from an import.')).toBeVisible();
});

test('bring in another CRM’s history, and take it back out', async ({ page }) => {
  const who = uniqueName('Hana');
  const url = await addPerson(page, who);
  await page.goto('/import');
  await page.locator('input[type=file]').setInputFiles({
    name: 'activities.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      `Activity Date,Type,Contact,Notes\n03/04/2025,Meeting,${who.full},Talked about Lisbon\n05/06/2025,Call,Nobody Here,x\n`,
    ),
  });
  await expect(page.getByRole('button', { name: 'A call, meeting or note' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByLabel('03/04/2025 is written')).toHaveValue('mdy');
  await page.getByLabel('03/04/2025 is written').selectOption('dmy');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('1 person isn’t here yet: Nobody Here')).toBeVisible();
  await page.getByRole('button', { name: 'Import 1 row' }).click();
  await expect(page.getByText('Added 1 conversation.')).toBeVisible();

  const other = await page.context().newPage();
  await other.goto(url);
  await expect(other.getByText('Talked about Lisbon')).toBeVisible();
  await other.close();

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Taken back out.')).toBeVisible();
  await page.goto(url);
  await expect(page.getByRole('heading', { level: 1, name: who.full })).toBeVisible();
  await expect(page.getByText('Talked about Lisbon')).toHaveCount(0);
});

test('import a WhatsApp chat onto someone’s timeline', async ({ page }) => {
  await page.goto('/import');
  await page.getByRole('link', { name: 'WhatsApp chats' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Import WhatsApp chats' }),
  ).toBeVisible();
  await page.locator('input[type=file]').setInputFiles(file('WhatsApp Chat - Tomas Reyes.zip'));
  await expect(page.getByLabel('Which one is you?')).toHaveValue('Robin Tester');
  await expect(page.getByLabel('Who Tomas Reyes is')).toHaveValue('add');
  await page.getByLabel('Keep what was said').check();
  await expectNoSideScroll(page);
  await page.getByRole('button', { name: 'Log 3 days of chat' }).click();
  await expect(page.getByText('Added 3 conversations, 1 new person.')).toBeVisible();

  await page.goto('/people?q=Tomas');
  await page.getByRole('link', { name: /^Tomas Reyes/ }).click();
  await expect(page.getByText('WhatsApp call, 12 min.')).toBeVisible();
  await expect(page.getByText('Coffee on Thursday?')).toBeVisible();

  // The same chat again finds them and adds nothing.
  await page.goto('/import/whatsapp');
  await page.locator('input[type=file]').setInputFiles(file('WhatsApp Chat - Tomas Reyes.zip'));
  await expect(page.getByLabel('Who Tomas Reyes is')).toHaveValue('match');
  await page.getByRole('button', { name: 'Log 3 days of chat' }).click();
  await expect(page.getByText('Nothing new to add.')).toBeVisible();
});

test('connect Google Contacts, choose who comes in, and disconnect', async ({ page }) => {
  await page.goto('/settings/google');
  await expect(page.getByText(/^http:\/\/localhost:\d+\/api\/google\/callback$/)).toBeVisible();
  await page.getByLabel('Client ID').fill('123-abc.apps.googleusercontent.com');
  await page.getByLabel('Client secret').fill('GOCSPX-secret');
  await page.getByRole('button', { name: 'Connect Google' }).click();
  await expect(page).toHaveURL(/connected=1/);
  await expect(page.getByLabel('When someone in Google isn’t here')).toHaveValue('ask');

  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect(page.getByText('Done: 2 waiting on Suggestions.')).toBeVisible();
  await page.reload();
  await page.getByLabel('Who to sync').selectOption({ label: 'Only people labelled Climbing' });
  await page.getByLabel('When someone in Google isn’t here').selectOption('add');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved. Done: 1 added.')).toBeVisible();
  await expectNoSideScroll(page);

  await page.getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByRole('button', { name: 'Connect Google' })).toBeVisible();
  await page.goto('/people?q=Fromgoogle');
  await expect(page.getByRole('link', { name: /^Gia Fromgoogle/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Gus Fromgoogle/ })).toHaveCount(0);

  // A sign-in this app didn't start goes nowhere.
  await page.goto('/api/google/callback?state=made-up&code=x');
  await expect(page.getByText('That sign-in took too long or was already used.')).toBeVisible();
});
