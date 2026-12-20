const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_PACKAGE || 'playwright');

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    page.setDefaultTimeout(10000);
    let userId = 'fixture-admin';
    let sends = 0;
    const businessPhone = '+64 21 555 0100';
    const saved = '+64 21 555 0101';
    await page.routeWebSocket('**/*', () => {});
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/test')) sends++;
      const json = {
        '/api/auth/refresh': { user: { id: userId, role: 'ADMIN', fullName: 'Fixture Admin' } },
        '/api/admin/whatsapp-settings': { enabled: true },
        '/api/settings': { businessPhone },
        '/api/menu': [],
      }[path] || {};
      return route.fulfill({ json });
    });
    await page.goto('http://127.0.0.1:3216/dashboard/settings');
    const field = page.getByRole('textbox', { name: 'Test Phone Number' });
    const choose = name => page.getByRole('button', { name, exact: true });
    await field.fill(saved);
    await choose('Save number in this browser').click();
    await choose(saved).waitFor();
    await page.reload();
    await field.click();
    const target = await choose(saved).boundingBox();
    await page.mouse.move(target.x + 10, target.y + 10, { steps: 12 });
    await page.mouse.click(target.x + 10, target.y + 10);
    assert.equal(await field.inputValue(), saved);
    await choose(businessPhone).press('Enter');
    assert.equal(await field.inputValue(), businessPhone);
    userId = 'another-admin';
    await page.reload();
    await choose(businessPhone).waitFor();
    assert.equal(await choose(saved).count(), 0);
    userId = 'fixture-admin';
    await page.setViewportSize({ width: 390, height: 840 });
    await page.reload();
    await choose(saved).click();
    assert.equal(await field.inputValue(), saved);
    await choose('Remove ' + saved).click();
    await page.reload();
    await choose(businessPhone).waitFor();
    assert.equal(await choose(saved).count(), 0);
    await page.setViewportSize({ width: 1280, height: 900 });
    await choose('Order Settings').click();
    await page.getByText('WhatsApp template setup and sample values').click();
    assert.equal(await page.locator('summary').filter({ hasText: /octopus_/ }).count(), 10);
    await page.getByText('octopus_order_qris · id', { exact: true }).click();
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await choose('Copy message body').click();
    await page.getByText('octopus_order_qris · id copied').waitFor();
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /QRIS resmi.*\{\{8\}\}/);
    assert.equal(sends, 0);
    console.log('Mouse, keyboard, mobile layout, reload, account isolation and removal passed. No test sends.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
