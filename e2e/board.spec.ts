import { expect, test, type Browser, type Page } from '@playwright/test';

/** Opens the board in a fresh browser context (its own tab id) with a chosen display name. */
async function openBoard(browser: Browser, name: string, path = '/'): Promise<Page> {
  const context = await browser.newContext();
  await context.addInitScript((displayName) => {
    window.localStorage.setItem('kanban.displayName', displayName);
    // Turn simulated failures off for this browser so runs against a deployment (10% by default)
    // are deterministic; the rollback test forces 100% itself.
    if (!window.sessionStorage.getItem('e2e.initialised')) {
      window.localStorage.setItem('kanban.chaos', JSON.stringify({ failureRate: 0, latencyMs: 0 }));
      window.sessionStorage.setItem('e2e.initialised', '1');
    }
  }, name);
  const page = await context.newPage();
  await page.goto(path);
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  return page;
}

const column = (page: Page, name: string) => page.getByRole('region', { name });
const card = (page: Page, title: string) => page.getByRole('heading', { level: 3, name: title });
const handle = (page: Page, title: string) =>
  page.getByRole('button', { name: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.`) });

/** Moves a card with the keyboard: Space lifts it, arrows move it between columns, Space drops it. */
async function moveRight(page: Page, title: string, columns: number) {
  await handle(page, title).focus();
  await page.keyboard.press('Space');
  for (let i = 0; i < columns; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
}

test('a task created, moved and deleted in one tab shows up in another without reload', async ({ browser }) => {
  const alice = await openBoard(browser, 'Alice');
  const bob = await openBoard(browser, 'Bob');
  const title = `Prepare demo ${Date.now()}`;

  // Each tab sees the other person in the header's online avatars.
  await expect(alice.getByTitle('Bob', { exact: true })).toBeVisible();
  await expect(bob.getByTitle('Alice', { exact: true })).toBeVisible();
  await expect(bob.getByTitle('Bob (you)', { exact: true })).toBeVisible();

  await alice.getByRole('button', { name: 'New task', exact: true }).click();
  await alice.getByLabel('Title', { exact: true }).fill(title);
  await alice.getByRole('radio', { name: 'Todo', exact: true }).check({ force: true });
  await alice.getByRole('button', { name: 'Create task', exact: true }).click();
  await expect(card(alice, title)).toBeVisible();
  await expect(column(bob, 'Todo').getByRole('heading', { name: title })).toBeVisible();

  await moveRight(alice, title, 2);
  await expect(column(alice, 'Done').getByRole('heading', { name: title })).toBeVisible();
  await expect(column(bob, 'Done').getByRole('heading', { name: title })).toBeVisible();
  await expect(bob.getByText('Alice', { exact: true })).toBeVisible();

  await card(alice, title).click();
  await alice.getByRole('button', { name: 'Delete task', exact: true }).click();
  await alice.getByRole('button', { name: 'Yes, delete it', exact: true }).click();
  await expect(card(alice, title)).toHaveCount(0);
  await expect(card(bob, title)).toHaveCount(0);
});

test('a move that fails on the server rolls back and shows an error', async ({ browser }) => {
  const alice = await openBoard(browser, 'Alice');
  const bob = await openBoard(browser, 'Bob');
  const title = 'Release notes for v2.4';
  await expect(column(alice, 'In Progress').getByRole('heading', { name: title })).toBeVisible();

  await alice.getByRole('button', { name: 'Settings', exact: true }).click();
  await alice.getByRole('radio', { name: 'Always fail', exact: true }).check({ force: true });
  await alice.keyboard.press('Escape');

  await moveRight(alice, title, 1);
  await expect(alice.getByText(`Couldn't move "${title}". It's back where it was.`)).toBeVisible();
  await expect(column(alice, 'In Progress').getByRole('heading', { name: title })).toBeVisible();
  await expect(column(alice, 'Done').getByRole('heading', { name: title })).toHaveCount(0);
  await expect(column(bob, 'In Progress').getByRole('heading', { name: title })).toBeVisible();
  await expect(alice.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
});

test('search and filters are restored from the URL after a reload', async ({ browser }) => {
  const page = await openBoard(browser, 'Alice');
  await page.getByRole('searchbox', { name: 'Search titles' }).fill('buffer');
  await page.getByRole('button', { name: 'High', exact: true }).click();
  await expect(page).toHaveURL(/q=buffer/);
  await expect(page).toHaveURL(/priority=high/);

  await page.reload();
  await expect(page.getByRole('searchbox', { name: 'Search titles' })).toHaveValue('buffer');
  await expect(page.getByRole('button', { name: 'High', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page, 'Fix video buffering on slow 3G connections')).toBeVisible();
  await expect(card(page, 'Typo-tolerant title search')).toHaveCount(0);
});

test('my unsaved description survives a remote edit and shows the conflict hint', async ({ browser }) => {
  const title = 'Crash reporting in the Android app';
  const alice = await openBoard(browser, 'Alice');
  const bob = await openBoard(browser, 'Bob');

  await card(alice, title).click();
  const aliceDescription = alice.getByLabel('Description', { exact: true });
  const run = Date.now();
  await aliceDescription.fill(`Alice is still typing this ${run}`);

  await card(bob, title).click();
  const bobDescription = bob.getByLabel('Description', { exact: true });
  await bobDescription.fill(`Bob rewrote the description ${run}`);
  await bob.getByLabel('Title', { exact: true }).focus();

  await expect(alice.getByText('Bob changed this while you were editing.')).toBeVisible();
  await expect(aliceDescription).toHaveValue(`Alice is still typing this ${run}`);

  await alice.getByRole('button', { name: 'Use theirs', exact: true }).click();
  await expect(aliceDescription).toHaveValue(`Bob rewrote the description ${run}`);
});
