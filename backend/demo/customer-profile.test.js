import assert from 'node:assert/strict';
import { test } from 'node:test';
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { password, seedDemo, startDemo } from './helpers/demoStore.js';

const { db } = useTestDatabase();

test('the mobile profile uses the real session and isolates two customer accounts', async (t) => {
  const { buyer, rival } = await seedDemo(db);
  const rivalAddress = 'Example'.repeat(20) + ' Street';
  await db.user.update({ where: { id: rival.id }, data: { homeAddress: rivalAddress } });
  const { origin, browser, inbox } = await startDemo(t, db);
  const page = await browser.newPage({ viewport: { width: 320, height: 700 } });
  const target = `/profile?userId=${rival.id}`;

  async function signIn(email) {
    await page.getByRole('heading', { name: 'Welcome back' }).waitFor();
    assert.equal(new URL(page.url()).pathname, '/login');
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(origin + target);
  }

  async function openNavigation() {
    const toggle = page.getByRole('button', { name: 'Toggle navigation' });
    await toggle.focus();
    await page.keyboard.press('Enter');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  }

  await page.goto(origin + target);
  await signIn(buyer.email);
  const profile = page.getByRole('region', { name: 'My profile' });
  await profile.getByText(buyer.homeAddress, { exact: true }).waitFor();
  await profile.getByText(buyer.email, { exact: true }).waitFor();
  assert.equal(await profile.getByText(rivalAddress, { exact: true }).count(), 0);

  const response = await page.request.get(origin + `/api/auth/me?userId=${rival.id}`);
  assert.equal(response.status(), 200);
  assert.equal(response.headers()['cache-control'], 'no-store');
  assert.deepEqual((await response.json()).user, {
    id: buyer.id, name: buyer.name, email: buyer.email, homeAddress: buyer.homeAddress, role: 'CUSTOMER',
  });

  await openNavigation();
  let reachedProfile = false;
  for (let tab = 0; tab < 10 && !reachedProfile; tab++) {
    await page.keyboard.press('Tab');
    reachedProfile = await page.getByRole('link', { name: 'My profile' })
      .evaluate((link) => document.activeElement === link);
  }
  assert.equal(reachedProfile, true);
  await page.keyboard.press('Enter');
  await page.waitForURL(origin + '/profile');

  await openNavigation();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('heading', { name: 'Welcome back' }).waitFor();
  assert.equal(await page.getByText(buyer.homeAddress, { exact: true }).count(), 0);

  await page.goto(origin + target);
  await signIn(rival.email);
  const address = profile.getByText(rivalAddress, { exact: true });
  await address.waitFor();
  assert.equal(await profile.getByText(buyer.email, { exact: true }).count(), 0);
  assert.equal(await address.evaluate((value) => value.scrollWidth <= value.clientWidth), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(inbox, []);
});
