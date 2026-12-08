import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import QRCode from 'qrcode';

const base = process.env.TEST_URL || 'http://127.0.0.1:3091';

let testCookie;

async function request(path, body) {
  if (!testCookie) {
    const login = await fetch(base + '/session/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'anubhav', password: process.env.TEST_TECH_PASSWORD })
    });
    assert.equal(login.status, 204, 'Set TEST_TECH_PASSWORD to the test instance credential.');
    testCookie = login.headers.get('set-cookie').split(';')[0];
  }
  const options = body === undefined ? undefined : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  };
  return fetch(base + '/api' + path, { ...options, headers: { ...options?.headers, Cookie: testCookie } });
}

test('concurrent checkout and return each commit exactly one audit event', async () => {
  const tag = '/assets/IT-1009';
  const previous = await (await request(tag)).json();
  assert.equal(previous.asset.status, 'available', 'Test requires an available asset in the test instance.');
  const employees = await (await request('/employees')).json();
  assert.equal((await request(tag + '/assign', { employeeId: '1' })).status, 400);
  assert.equal((await request('/assets/IT-9999')).status, 404);
  assert.equal((await request(tag + '/assign', { employeeId: 2147483647 })).status, 404);

  const invalidDates = ['2026-02-31', '2000-01-01'];
  for (const dueOn of invalidDates) {
    assert.equal((await request(tag + '/assign', { employeeId: employees[0].id, dueOn })).status, 400);
  }

  const dueOn = '2098-06-15';
  const checkouts = await Promise.all([
    request(tag + '/assign', { employeeId: employees[0].id, dueOn }),
    request(tag + '/assign', { employeeId: employees[1].id, dueOn })
  ]);
  assert.deepEqual(checkouts.map(({ status }) => status).sort(), [201, 409]);
  const checkedOut = await (await request(tag)).json();
  assert.equal(checkedOut.asset.status, 'assigned');
  assert.equal(checkedOut.asset.due_on, dueOn);
  const queue = await (await request('/returns')).json();
  assert.equal(queue.find((loan) => loan.tag === 'IT-1009')?.return_status, 'scheduled');
  assert.ok(queue.some((loan) => loan.return_status === 'overdue'));
  assert.ok(employees.slice(0, 2).some((employee) => employee.name === checkedOut.asset.employee));
  assert.equal(checkedOut.history.length, previous.history.length + 1);

  const returns = await Promise.all([request(tag + '/return', {}), request(tag + '/return', {})]);
  assert.deepEqual(returns.map(({ status }) => status).sort(), [200, 409]);
  const returned = await (await request(tag)).json();
  assert.equal(returned.asset.status, 'available');
  assert.equal(returned.asset.employee, null);
  assert.ok(!(await (await request('/returns')).json()).some((loan) => loan.tag === 'IT-1009'));
  assert.equal(returned.history.length, previous.history.length + 2);
  assert.deepEqual(returned.history.slice(0, 2).map(({ action }) => action), ['returned', 'assigned']);
  assert.ok(returned.history.slice(0, 2).every((event) => event.employee === checkedOut.asset.employee));
  assert.ok(returned.history.slice(0, 2).every((event) => event.actor === 'Demo technician'));

  const events = await (await request('/activity')).json();
  assert.ok(events.some((event) => event.id === returned.history[0].id));
});

// Chrome's fake camera accepts a single repeated YUV frame.
async function writeCameraFixture(filename, tag) {
  const { modules } = QRCode.create(tag);
  const width = 320;
  const luminance = Buffer.alloc(width * width, 235);
  // Keep the entire label inside the scanner's central crop.
  const cell = Math.floor(width / (modules.size + 16));
  const offset = Math.floor((width - cell * modules.size) / 2);
  for (let row = 0; row < modules.size; row++) {
    for (let column = 0; column < modules.size; column++) {
      if (!modules.get(row, column)) continue;
      for (let line = 0; line < cell; line++) {
        const start = (offset + row * cell + line) * width + offset + column * cell;
        luminance.fill(16, start, start + cell);
      }
    }
  }
  const header = Buffer.from(`YUV4MPEG2 W${width} H${width} F15:1 Ip A1:1 C420jpeg\nFRAME\n`);
  await writeFile(filename, Buffer.concat([header, luminance, Buffer.alloc(width * width / 2, 128)]));
}

test('browser supports QR upload, camera lookup, checkout and return', { timeout: 45_000 }, async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'asset-checkout-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const cameraFile = join(temp, 'asset.y4m');
  await writeCameraFixture(cameraFile, 'IT-1004');

  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROME || undefined,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
      '--use-file-for-fake-video-capture=' + cameraFile]
  });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1280, height: 850 }, permissions: ['camera', 'clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.clock.install();
  await page.goto(base);
  await page.getByRole('heading', { name: 'Your pickup pass' }).waitFor();
  assert.equal(await page.locator('.qr-pass img').evaluate((image) => image.complete && image.naturalWidth > 0), true);
  await page.clock.runFor(3600);
  await page.getByRole('heading', { name: 'All checked in' }).waitFor();
  await page.getByRole('link', { name: 'View demo workspace' }).click();
  await page.getByRole('heading', { name: 'Equipment workspace' }).waitFor();
  await page.locator('summary', { hasText: 'Jabra Evolve 40' }).click();
  await page.getByText(/Headset and cable inspected/).waitFor();
  await page.getByRole('link', { name: 'Technician sign in' }).click();
  await page.getByLabel('Username').fill('anubhav');
  await page.getByLabel('Password', { exact: true }).fill(process.env.TEST_TECH_PASSWORD);
  await page.getByRole('button', { name: /Sign in/ }).click();
  await page.waitForURL('**/workspace/');
  await page.getByRole('link', { name: /Dell Latitude 5440/ }).waitFor();
  await page.getByRole('searchbox', { name: 'Search equipment' }).fill('IT-1001');
  assert.equal(await page.locator('#asset-rows tr').count(), 1);
  await page.getByRole('searchbox', { name: 'Search equipment' }).fill('');

  const image = await request('/assets/IT-1001/qr');
  assert.equal(image.headers.get('content-type'), 'image/png');
  const buffer = Buffer.from(await image.arrayBuffer());
  await page.getByRole('button', { name: 'Scan QR' }).click();
  await page.locator('#qr-image').setInputFiles({ name: 'asset.png', mimeType: 'image/png', buffer });
  await page.getByRole('heading', { name: 'Dell Latitude 5440' }).waitFor();

  const employee = await page.locator('#employee option').nth(1).getAttribute('value');
  await page.getByLabel('Employee (required)').selectOption(employee);
  await page.getByRole('button', { name: 'Assign device' }).click();
  await page.getByText('Asset assigned.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Close asset details' }).click();
  await page.getByRole('link', { name: 'Returns', exact: true }).click();
  await page.locator('#return-rows tr').filter({ hasText: 'Dell Latitude 5440' }).waitFor();
  await page.getByLabel('Filter loans by due status').selectOption('overdue');
  await page.locator('#return-rows tr').filter({ hasText: 'Lenovo ThinkPad T14' }).waitFor();
  assert.equal(await page.locator('#return-rows tr').filter({ hasText: 'Dell Latitude 5440' }).count(), 0);
  await page.getByLabel('Filter loans by due status').selectOption('');
  await page.locator('#return-rows').getByRole('link', { name: /Dell Latitude 5440/ }).click();
  await page.getByRole('button', { name: 'Copy follow-up' }).click();
  await page.getByText('Follow-up copied.', { exact: true }).waitFor();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /IT-1001/);
  await page.getByRole('button', { name: 'Return device' }).click();
  await page.getByText('Asset returned.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Close asset details' }).click();
  await page.locator('#return-rows tr').filter({ hasText: 'Dell Latitude 5440' }).waitFor({ state: 'detached' });
  await page.getByRole('link', { name: 'Audit history' }).click();
  await page.locator('#activity-rows tr').filter({ hasText: 'Dell Latitude 5440' })
    .filter({ hasText: 'Returned' }).first().waitFor();

  await page.getByRole('link', { name: 'Inventory', exact: true }).click();
  await page.getByRole('button', { name: 'Scan QR' }).click();
  await page.getByRole('button', { name: 'Start camera' }).click();
  await page.getByRole('heading', { name: 'HP EliteBook 840' }).waitFor({ timeout: 12000 });
  await page.getByRole('button', { name: 'Close asset details' }).click();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Scan QR' }).click();
  await page.getByLabel('Asset tag', { exact: true }).fill('it-1007');
  await page.getByRole('button', { name: 'Look up' }).click();
  await page.getByRole('heading', { name: 'CalDigit TS4' }).waitFor();
  assert.deepEqual(pageErrors, []);
});
