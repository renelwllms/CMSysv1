const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_PACKAGE || 'playwright');

const base = process.env.QR_BROWSER_URL || 'http://localhost:3214';
if (!['localhost', '127.0.0.1'].includes(new URL(base).hostname)) {
  throw new Error('Use an isolated local frontend for this browser test');
}

const product = {
  id: 'tea', name: 'Iced Tea', nameId: 'Es Teh', price: 15000, category: 'DRINKS',
  sizes: [{ label: 'Large', price: 18000 }], modifiers: [{ label: 'Oat milk', price: 2000 }],
};
const config = {
  enabled: true, messagingEnabled: true, tableNumber: '06', businessName: 'Octopus Cafe', methods: ['CASH', 'QRIS', 'BANK_TRANSFER'],
  taxRate: 10, serviceChargeRate: 5, cashierSound: true, kitchenSound: true,
};

async function test(browser, { lang, phone, decline, dark, width, method, message, legacy = false }) {
  const page = await browser.newPage({ viewport: { width, height: 850 }, colorScheme: dark ? 'dark' : 'light', serviceWorkers: 'block' });
  const errors = [];
  const posts = [];
  const headers = [];
  const orderId = 'fixture-order';
  const token = 'fixture-token';
  await page.route('**/manifest.webmanifest', route => route.abort());
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async route => {
    const request = route.request();
    const endpoint = new URL(request.url()).pathname;
    const ok = (json, status = 200) => route.fulfill({ json, status });
    if (endpoint === '/api/menu') return ok([product]);
    if (endpoint === '/api/settings') return ok({ currency: 'IDR', enableCabinetFoods: true });
    if (endpoint === '/api/checkout/config') return ok({ ...config, enabled: !legacy, messagingEnabled: message !== 'FAILED' });
    if (endpoint === '/api/orders' && legacy) return ok({ orderNumber: 'ORD-FIXTURE-002', totalAmount: '18000' }, 201);
    if (endpoint === '/api/checkout/quote') return ok({ total: '23000' });
    if (endpoint === '/api/checkout/orders' && request.method() === 'POST') {
      posts.push(request.postDataJSON());
      return ok({ id: orderId, orderNumber: 'ORD-FIXTURE-001', token }, 201);
    }
    if (endpoint === '/api/checkout/orders/' + orderId) {
      headers.push(request.headers());
      return ok({
        id: orderId, tableId: 'fixture-table', tableNumber: '06', orderNumber: 'ORD-FIXTURE-001',
        expiresAt: new Date(Date.now() + 30 * 60_000), serverTime: new Date(), paymentStatus: 'PENDING',
        status: 'AWAITING_PAYMENT', methods: config.methods, method, total: '23000', subtotal: '20000', tax: '2000', service: '1000',
        language: lang === 'en' ? 'ENGLISH' : 'INDONESIAN', businessName: 'Octopus Cafe',
        instruction: method === 'QRIS' ? { id: 'QRIS resmi', en: 'Official QRIS' } : { id: 'Tunjukkan nomor pesanan ini dan bayar di kasir.', en: 'Show this order number and pay at the counter.' },
        orderMessageStatus: message, businessWhatsApp: '+628123456789',
        proofEnabled: method !== 'CASH',
        qrisAssetId: method === 'QRIS' ? 'merchant-image' : null,
        bank: method === 'BANK_TRANSFER' ? { name: 'Fixture Bank', number: '0000', holder: 'Cafe fixture' } : null,
        items: [{ id: 'line', name: product.name, nameId: product.nameId, quantity: 1, size: 'Large', modifiers: product.modifiers, subtotal: '20000' }],
      });
    }
    if (endpoint === '/api/checkout/asset/merchant-image') {
      return route.fulfill({ status: 200, contentType: 'image/png',
        body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVQImWNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64') });
    }
    return ok({}, 401);
  });
  await page.goto(base + '/order?table=fixture-table', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.getByRole('heading', { name: 'Lihat Menu' }).waitFor();
  await page.getByText('Meja 06', { exact: true }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Nomor WhatsApp', exact: true }).count(), 0);
  if (lang === 'en') await page.getByRole('button', { name: 'English', exact: true }).click();
  await page.getByRole('button', { name: lang === 'en' ? 'Add Iced Tea' : 'Tambah Es Teh' }).click();
  if (!legacy) await page.getByRole('checkbox', { name: /Oat milk/ }).check();
  await page.getByRole('button', { name: lang === 'en' ? 'Add to Cart' : 'Tambah ke Keranjang', exact: true }).click();
  const cartName = lang === 'en' ? /Your Cart \(1\)/ : /Keranjang Anda \(1\)/;
  await page.getByRole('button', { name: cartName }).click();
  await page.getByRole('textbox', { name: lang === 'en' ? 'Your name' : 'Nama Anda' }).fill('Fixture Customer');
  if (phone) {
    await page.getByRole('textbox', { name: 'WhatsApp number' }).fill('081212345678');
  }
  if (phone && !legacy && message !== 'FAILED') {
    const optIn = page.getByRole('checkbox', { name: /I agree to receive/ });
    assert.equal(await optIn.isChecked(), false);
    if (!decline) await optIn.check();
  }
  if (method === 'QRIS') await page.getByRole('radio', { name: 'QRIS', exact: true }).check();
  if (method === 'BANK_TRANSFER') await page.getByRole('radio', { name: 'Bank Transfer', exact: true }).check();
  await page.getByRole('button', { name: lang === 'en' ? 'Review Order' : 'Tinjau Pesanan', exact: true }).click();
  await page.getByRole('button', { name: lang === 'en' ? 'Submit Order' : 'Kirim Pesanan', exact: true }).click({ noWaitAfter: true });
  if (legacy) {
    await page.getByText(/For cash, show this order number/).waitFor();
    await page.getByText('ORD-FIXTURE-002').waitFor();
    await page.close();
    return;
  }
  if ((!phone || decline) && message !== 'FAILED') {
    const title = decline ? 'Continue Without WhatsApp Notifications?'
      : lang === 'en' ? 'Continue Without WhatsApp?' : 'Lanjutkan Tanpa WhatsApp?';
    const dialog = page.getByRole('dialog', { name: title });
    await dialog.waitFor();
    assert.equal(posts.length, 0);
    assert.equal(await dialog.getByRole('button', { name: lang === 'en' ? decline ? 'Review Consent' : 'Enter WhatsApp Number' : 'Masukkan Nomor WhatsApp' }).count(), 1);
    const continuation = dialog.getByRole('button', { name: lang === 'en' ? 'Continue Without WhatsApp' : 'Lanjutkan Tanpa WhatsApp', exact: true });
    assert.ok((await continuation.boundingBox()).height >= 44);
    await continuation.click({ noWaitAfter: true });
  }
  await page.getByRole('heading', { name: 'ORD-FIXTURE-001' }).waitFor({ timeout: 45_000 }).catch(async error => {
    const content = await page.locator('body').innerText({ timeout: 3000 }).catch(() => '');
    throw new Error(error.message + '\nPage text: ' + content.slice(0, 700) + '\nBrowser errors: ' + errors.join(', '));
  });
  await page.getByText(/Available options|Pilihan ·/).waitFor();
  if (method === 'CASH') await page.getByText(/Tunjukkan nomor pesanan/).waitFor();
  assert.equal(await page.getByText(/Check WhatsApp|Lihat pesan WhatsApp|wait for a WhatsApp message/i).count(), 0);
  if (method !== 'CASH') assert.match(await page.getByRole('link', { name: /Ask the cashier/ }).getAttribute('href'), /ORD-FIXTURE-001/);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].language, lang === 'id' ? 'INDONESIAN' : 'ENGLISH');
  assert.equal(posts[0].consent, Boolean(phone && !decline));
  assert.equal(posts[0].expectedTotal, 23000);
  assert.equal(posts[0].paymentMethod, method);
  assert.deepEqual(posts[0].items[0].modifiers, ['Oat milk']);
  assert.equal(headers[0].authorization, 'Bearer ' + token);
  assert.equal(new URL(page.url()).search, '');
  assert.equal(new URL(page.url()).hash, '#' + orderId + '.' + token);
  assert.equal(await page.getByRole('link', { name: /download receipt|unduh struk/i }).count(), 0);
  if (method === 'QRIS') {
    await page.getByRole('link', { name: 'Download QRIS' }).waitFor();
    await page.getByText(/Scan the QRIS code below/).waitFor();
    await page.getByRole('button', { name: 'Bahasa Indonesia' }).click();
    await page.getByText(/Pindai kode QRIS/).waitFor();
    await page.reload();
    await page.getByText(/Pindai kode QRIS/).waitFor();
    await page.getByRole('link', { name: 'Unduh QRIS' }).waitFor();
    await page.getByLabel(/Unggah bukti pembayaran/).waitFor();
    await page.getByRole('button', { name: 'English' }).click();
    await page.getByText(/Upload proof on this page/).waitFor();
  }
  if (method === 'BANK_TRANSFER') {
    await page.getByText('Fixture Bank · Cafe fixture').waitFor();
    assert.equal(await page.getByRole('button', { name: /^Copy / }).count(), 3);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth
    ? Array.from(document.querySelectorAll('main *')).filter(node => node.getBoundingClientRect().right > innerWidth + 1)
      .map(node => node.tagName + ' ' + node.className).slice(0, 8)
    : []);
  assert.deepEqual(overflow, [], 'The confirmation page must fit its viewport');
  await page.getByRole('link', { name: lang === 'id' ? 'Buat Pesanan Baru' : 'Place Another Order' }).click();
  await page.getByRole('button', { name: lang === 'id' ? /Keranjang Anda \(0\)/ : /Your Cart \(0\)/ }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    await test(browser, { lang: 'id', phone: false, dark: false, width: 390, method: 'CASH' });
    await test(browser, { lang: 'en', phone: true, dark: true, width: 390, method: 'QRIS', message: 'ACCEPTED' });
    await test(browser, { lang: 'en', phone: true, decline: true, dark: false, width: 1280, method: 'BANK_TRANSFER' });
    await test(browser, { lang: 'en', phone: false, dark: false, width: 390, method: 'BANK_TRANSFER', message: 'FAILED' });
    await test(browser, { lang: 'en', phone: true, dark: false, width: 390, method: 'CASH', legacy: true });
    console.log('5 browser checkout flows passed on mobile and desktop');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
