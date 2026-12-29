import { expect, test, type Page } from '@playwright/test';
import { addPerson, openPalette, uniqueName } from './helpers';

test('⌘K finds a person and a note, and opens them', async ({ page, isMobile }) => {
  const name = uniqueName('Evelyn');
  const url = await addPerson(page, name, { company: 'Census Bureau' });
  const path = new URL(url).pathname;
  const phrase = `zebra${Math.random().toString(36).slice(2, 6)}`;
  await page
    .getByRole('textbox', { name: 'Add a note…' })
    .fill(`Talked about the ${phrase} project`);
  await page.getByRole('button', { name: 'Save note' }).click();
  await expect(page.getByText(phrase)).toBeVisible();

  // Type a name and press Enter straight away: it opens them, it doesn't add a new person.
  await page.goto('/');
  let dialog = await openPalette(page, isMobile);
  await dialog.getByRole('combobox').fill(name.full);
  await dialog.getByRole('combobox').press('Enter');
  await expect(page).toHaveURL(url);
  await expect(page.getByRole('heading', { level: 1, name: name.full })).toBeVisible();

  // Notes show their text.
  await page.goto('/');
  dialog = await openPalette(page, isMobile);
  await dialog.getByRole('combobox').fill(phrase);
  const hit = dialog.getByRole('option', { name: `Note: Talked about the ${phrase} project` });
  await expect(hit).toBeVisible();
  await hit.click();
  await expect(page).toHaveURL(new RegExp(path));

  // Still only one of them.
  await page.goto(`/people?q=${name.last}`);
  await expect(page.getByRole('link', { name: new RegExp(`^${name.full}`) })).toHaveCount(1);
});

test('finds what was said in a call, a nickname and a typo', async ({ page, isMobile }) => {
  const name = uniqueName('Robert');
  const url = await addPerson(page, name);
  const id = new URL(url).pathname.split('/').pop()!;
  // Letters only: words with digits have to be typed right.
  const topic = `quokka${uniqueName('').last.replace(/\d/g, 'x').slice(4)}`;
  await page.getByRole('textbox', { name: 'Add a note…' }).fill(`Plans for the ${topic} trip`);
  await page.getByRole('button', { name: 'Save note' }).click();
  await expect(page.getByText(topic)).toBeVisible();

  // A short name and the last name, the way you'd say it.
  await page.goto('/');
  let dialog = await openPalette(page, isMobile);
  await dialog.getByRole('combobox').fill(`bob ${name.last}`);
  await expect(dialog.getByRole('option').first()).toContainText(name.full);

  // "bob <topic>": what you talked about with them.
  await dialog.getByRole('combobox').fill(`bob ${topic}`);
  await dialog.getByRole('option', { name: `See everything for “bob ${topic}”` }).click();
  await expect(page).toHaveURL(/\/search\?q=bob/);
  await expect(page.getByRole('heading', { name: 'Notes' })).toBeVisible();
  await page.getByRole('link', { name: new RegExp(topic) }).click();
  await expect(page).toHaveURL(new RegExp(`${id}#note_`));

  // A slip in a word nothing else has.
  const slip = topic.replace('quokka', 'qoukka');
  await page.goto(`/search?q=${slip}`);
  await expect(page.getByText('These are close.')).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(topic) })).toBeVisible();
});

test('⌘K finds names with the server unreachable, and forgets them on sign-out', async ({
  page,
  context,
  isMobile,
}) => {
  const name = uniqueName('Katherine');
  const url = await addPerson(page, name);
  await page.goto('/');
  let dialog = await openPalette(page, isMobile);
  // The list is on the device once it has been checked with the server.
  await expect
    .poll(() => savedNames(page), { message: 'names saved on the device' })
    .toContain(name.full);
  await page.keyboard.press('Escape');

  await context.setOffline(true);
  dialog = await openPalette(page, isMobile);
  await dialog.getByRole('combobox').fill(`kate ${name.last}`);
  await expect(dialog.getByRole('option', { name: name.full })).toBeVisible();
  await context.setOffline(false);
  await dialog.getByRole('combobox').press('Enter');
  await expect(page).toHaveURL(url);

  // The sign-in screen leaves nothing behind.
  await context.clearCookies();
  await page.goto('/login');
  await expect.poll(() => savedNames(page)).toBe('[]');
});

/** The names kept in this browser, as text. */
function savedNames(page: Page) {
  return page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const open = indexedDB.open('crm-names', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('lists');
        open.onsuccess = () => {
          const all = open.result.transaction('lists').objectStore('lists').getAll();
          all.onsuccess = () => {
            open.result.close();
            resolve(JSON.stringify(all.result));
          };
        };
      }),
  );
}

test('⌘K runs commands', async ({ page, isMobile }) => {
  await page.goto('/people');
  const dialog = await openPalette(page, isMobile);
  await dialog.getByRole('combobox').fill('new person');
  await dialog.getByRole('combobox').press('Enter');
  await expect(page).toHaveURL(/\/people\/new/);
});

test('finds what’s filled in for a custom field', async ({ page, isMobile }) => {
  const name = uniqueName('Dana');
  const url = await addPerson(page, name);
  const field = `Diet ${name.last}`;
  const details = page.locator('#details');
  await details.getByRole('button', { name: '+ Add a detail' }).click();
  // Asked only once there's a field to choose from.
  const which = details.getByLabel('Which detail');
  if (await which.count()) await which.selectOption({ label: 'New field…' });
  await details.getByLabel('Field name').fill(field);
  await details.getByLabel('Value').fill('Pescatarian');
  await details.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(details.getByText('Pescatarian', { exact: true })).toBeVisible();

  await page.goto('/');
  const dialog = await openPalette(page, isMobile);
  await dialog.getByRole('combobox').fill(`${name.last} pescatarian`);
  const hit = dialog.getByRole('option', { name: `${field}: Pescatarian` });
  await expect(hit).toContainText(name.full);
  await hit.click();
  await expect(page).toHaveURL(`${url}#details`);
});
