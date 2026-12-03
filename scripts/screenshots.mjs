// Walks through the app in demo mode and saves screenshots for the user guide.
// Usage: npm run build && node scripts/screenshots.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright-core';

const out = process.argv.includes('--packaged') ? path.join(os.tmpdir(), 'aaf-packaged-shots') : 'docs/images';
fs.mkdirSync(out, { recursive: true });
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'aaf-shots-'));
const packaged = process.argv.includes('--packaged');
const app = await electron.launch({
  ...(packaged ? { executablePath: 'release/win-unpacked/AI Assistant Forwarder.exe', args: [] } : { args: ['.'] }),
  env: { ...process.env, AAF_DEMO: '1', AAF_USER_DATA: userData, AAF_DEMO_SCAN_MS: '5000', AAF_DEMO_TICK_MS: '2500' },
});
const errors = [];
const page = await app.firstWindow();
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.setViewportSize({ width: 1040, height: 760 });
const shot = async (name) => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log('saved', name);
};
const click = (text) => page.getByRole('button', { name: text, exact: false }).first().click();

await page.getByText('Welcome to AI Assistant Forwarder').waitFor();
await shot('01-welcome');
await click("Let's start");
await page.locator('.qr svg').waitFor({ timeout: 15000 });
await shot('02-link-whatsapp');
await page.getByText('WhatsApp is linked').waitFor({ timeout: 20000 });
await shot('03-linked');
await click('Continue');
await page.getByText('Which assistant do you use?').waitFor();
await page.getByRole('radio', { name: /Instinct/ }).click();
await shot('04-choose-assistant');
await click('Continue');
await page.getByText('Connect your assistant').waitFor();
await page.getByPlaceholder('yourname@mail.instinct.com').fill('sam@mail.instinct.com');
await click('Save');
// Before signing in: the sign-in buttons and Google's "unverified app" help (check only, not in the guide).
await page.getByText('Google says "Google hasn\'t verified this app"?').click();
await page.getByText('Sign in with Google').scrollIntoViewIfNeeded();
await page.screenshot({ path: path.join(process.env.AAF_SHOT_CHECK_DIR ?? os.tmpdir(), 'connect-before-signin.png'), fullPage: true });
await click('Sign in with Google');
await page.getByText('Signed in as').waitFor({ timeout: 15000 });
await page.getByText('Tell Instinct about the app').scrollIntoViewIfNeeded();
await shot('05-connect');
await page.getByRole('button', { name: 'Continue' }).last().click();
await page.getByText('Which chats should your assistant see?').waitFor();
await page.getByText('Family Group').first().waitFor({ timeout: 10000 });
await page.getByRole('switch', { name: /Forward Family Group/ }).click();
await page.getByRole('switch', { name: /Forward Book Club/ }).click();
await page.getByRole('button', { name: 'Add a note for your assistant' }).first().click();
await page.getByRole('textbox', { name: /Note about Family Group/ }).fill("My parents, my sister Dana and her husband. We plan family dinners here.");
await page.locator('form.chat-note').getByRole('button', { name: 'Save' }).click();
await page.getByRole('textbox', { name: 'About you' }).fill("I'm Sam. I'm married to Alex, and our kids are Noa (9, in 4th grade) and Ben (6, in kindergarten).");
await page.getByRole('textbox', { name: 'About you' }).locator('xpath=..').getByRole('button', { name: 'Save' }).click();
await page.getByText('✓ Saved').waitFor();
await page.evaluate(() => window.scrollTo(0, 0));
await shot('06-pick-chats');
await page.getByRole('textbox', { name: 'About you' }).scrollIntoViewIfNeeded();
await page.screenshot({ path: path.join(process.env.AAF_SHOT_CHECK_DIR ?? os.tmpdir(), 'pick-chats-about-you.png') });
await page.getByRole('button', { name: 'Continue' }).last().click();
await click('Send test');
await page.getByText('Test sent.').waitFor({ timeout: 15000 });
await shot('07-test');
await click('It worked, continue');
await page.getByText("You're all set").waitFor();
await shot('08-done');
await click('Open my dashboard');
await page.getByRole('tab', { name: 'Overview' }).waitFor();
await page.getByText(/[1-9]\d* messages? *$/).first().waitFor({ timeout: 15000 }).catch(() => {});
await shot('09-dashboard');
await page.getByRole('tab', { name: 'Chats' }).click();
await shot('10-chats');
await page.getByRole('tab', { name: /Send as me/ }).click();
await page.getByRole('switch', { name: 'Allow send as me' }).click();
await page.getByText('Which chats can Instinct use?').waitFor();
await page.getByRole('radio', { name: 'Ask me' }).first().click();
await shot('11-send-as-me');
await page.getByRole('tab', { name: 'Settings' }).click();
await shot('12-settings');

await app.close();
if (errors.length) { console.error('Page errors:\n' + errors.join('\n')); process.exit(1); }
console.log('All screenshots saved; no page errors.');
