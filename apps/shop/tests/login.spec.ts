import { test, expect } from 'niddy/playwright';
import { ACCOUNT } from './helpers';

test('the account page sends a signed-out visitor to sign in', async ({ page }) => {
  await page.goto('/account');
  await expect(page).toHaveURL(/\/account\/login$/);
  await expect(page.locator('h1')).toHaveText('Sign in');
});

test('a wrong password is refused', async ({ page }) => {
  await page.goto('/account/login');
  await page.fill('#login-email', ACCOUNT.email);
  await page.fill('#login-password', 'wrong');
  await page.click('#login button[type=submit]');
  await expect(page.locator('#login-error')).toHaveText('That email and password don’t match.');
});

test('signing in from the header lands on the account page', async ({ page }) => {
  await page.goto('/');
  await page.click('#nav-account');
  await page.fill('#login-email', ACCOUNT.email);
  await page.fill('#login-password', ACCOUNT.password);
  await page.click('#login button[type=submit]');
  await expect(page.locator('#account-greeting')).toHaveText('Hello, Rae');
});
