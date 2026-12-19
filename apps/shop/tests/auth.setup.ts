// The setup project: signs in through the login page once and saves the session for the account
// tests. It imports niddy's test too, so the sign-in itself is recorded.

import { test as setup, expect } from 'niddy/playwright';
import { ACCOUNT, SIGNED_IN } from './helpers';

setup('sign in as the test angler', async ({ page }) => {
  await page.goto('/account/login');
  await page.fill('#login-email', ACCOUNT.email);
  await page.fill('#login-password', ACCOUNT.password);
  await page.click('#login button[type=submit]');
  await expect(page.locator('#account-greeting')).toHaveText('Hello, Rae');
  await page.context().storageState({ path: SIGNED_IN });
});
