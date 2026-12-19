import { expect, test } from '@playwright/test';

test('the blank shell loads and core runs in the browser', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/');
  await expect(page).toHaveTitle('MCP-Doom');
  await expect(page.locator('#status')).toHaveText(/^MCP-Doom \d+\.\d+\.\d+ · /);
  expect(errors).toEqual([]);
});

test('/wads/ is served but cannot escape the folder', async ({ request }) => {
  const readme = await request.get('/wads/README.md');
  expect(readme.ok()).toBe(true);
  expect(await readme.text()).toContain('Freedoom');

  // Path traversal is flattened to wads/package.json, which doesn't exist.
  const escape = await request.get('/wads/..%2Fpackage.json');
  expect(await escape.text()).not.toContain('"devDependencies"');
});
