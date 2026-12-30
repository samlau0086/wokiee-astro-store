import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, request } from 'playwright';
import sharp from 'sharp';

const baseURL = process.env.STOREFRONT_URL || 'http://127.0.0.1:4322';
const outputDirectory = process.env.PAYPAL_OUTPUT_DIRECTORY || '.astro/paypal-devices';
const observationSeconds = Number(process.env.PAYPAL_OBSERVATION_SECONDS || 60);
assert.ok(Number.isFinite(observationSeconds) && observationSeconds >= 1, '观察时长必须至少为 1 秒');
const workers = Number(process.env.PAYPAL_WORKERS || 1);
assert.ok(Number.isInteger(workers) && workers >= 1 && workers <= 8, '并发数必须为 1 至 8');
// 来源为 DevTools EmulatedDevices.ts，固定版本便于复查设备参数。
const presetSource = 'https://chromium.googlesource.com/devtools/devtools-frontend/+/60b167cf95abfe5279e0bd5bf0a2b7654b7945f6/front_end/models/emulation/EmulatedDevices.ts';
const presets = [
  { name: 'iPhone SE', width: 375, height: 667, dpr: 2, platform: 'iPhone' },
  { name: 'iPhone 16', width: 393, height: 852, dpr: 3, platform: 'iPhone' },
  { name: 'iPhone 16 Pro Max', width: 440, height: 956, dpr: 3, platform: 'iPhone' },
  { name: 'Pixel 9', width: 412, height: 924, dpr: 2.625, platform: 'Android 14', model: 'Pixel 9' },
  { name: 'Pixel 9 Pro', width: 427, height: 952, dpr: 3, platform: 'Android 14', model: 'Pixel 9 Pro' },
  { name: 'Pixel 10', width: 412, height: 924, dpr: 2.625, platform: 'Android 16', model: 'Pixel 10' },
  { name: 'Samsung Galaxy A55', width: 360, height: 800, dpr: 2.25, platform: 'Android 14', model: 'SM-A556B' },
  { name: 'Pixel 9 Pro Fold', width: 412, height: 922, dpr: 2.625, platform: 'Android 14', model: 'Pixel 9 Pro Fold', unfolded: [836, 842] },
  { name: 'Galaxy Z Fold 6', width: 412, height: 968, dpr: 2.625, platform: 'Android 14', model: 'SM-F956U', unfolded: [744, 860] },
  { name: 'iPad Mini', width: 768, height: 1024, dpr: 2, platform: 'iPad' },
  { name: 'iPad Pro 13', width: 1032, height: 1376, dpr: 2, platform: 'Macintosh' },
  { name: 'Surface Pro 10', width: 960, height: 1440, dpr: 2, platform: 'Windows' },
  { name: 'Nest Hub Max', width: 1280, height: 800, dpr: 2, platform: 'Nest', landscapeOnly: true },
];
if (process.env.PAYPAL_DESKTOP_ONLY === '1') {
  presets.splice(0, presets.length,
    { name: 'Desktop DPR 1', width: 1440, height: 1000, dpr: 1, platform: 'Windows', landscapeOnly: true, desktop: true },
    { name: 'Desktop DPR 1.5', width: 1440, height: 1000, dpr: 1.5, platform: 'Windows', landscapeOnly: true, desktop: true },
  );
}

function userAgent(preset, version) {
  if (preset.platform === 'iPhone') {
    return 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
  }
  if (preset.platform === 'iPad') {
    return 'Mozilla/5.0 (iPad; CPU OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
  }
  if (preset.platform === 'Macintosh') {
    return 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15';
  }
  if (preset.platform === 'Windows') {
    return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36`;
  }
  if (preset.platform === 'Nest') {
    return `Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36 CrKey/1.54.250320`;
  }
  return `Mozilla/5.0 (Linux; ${preset.platform}; ${preset.model}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Mobile Safari/537.36`;
}

const address = {
  first_name: 'Payment', last_name: 'Tester', email: 'payment@example.test',
  address_1: '123 Main Street', city: 'New York', country: 'US', state: 'NY', postcode: '10001',
};
await mkdir(outputDirectory, { recursive: true });
const api = await request.newContext({ baseURL });
let config;
try {
  let response = await api.get('/api/checkout');
  for (let attempt = 0; attempt < 2 && [502, 503, 504].includes(response.status()); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    response = await api.get('/api/checkout');
  }
  assert.ok(response.ok(), `读取支付配置失败，HTTP ${response.status()}`);
  config = (await response.json()).__experimentalCart?.extensions?.wokiee_paypal;
  assert.ok(config?.client_id, '后台没有返回公开 PayPal Client ID');
} finally {
  await api.dispose();
}
const cart = {
  items: [{ key: 'device-test', name: 'Device test product', quantity: 1, prices: { price: '2500' } }],
  items_count: 1, needs_shipping: false, needs_payment: true, shipping_rates: [],
  billing_address: address, shipping_address: address, payment_methods: Object.keys(config.methods),
  totals: { currency_code: config.currency, currency_minor_unit: 2, total_price: '2500', total_items: '2500' },
  extensions: { wokiee_paypal: config },
};
const browser = await chromium.launch({
  channel: process.env.PAYPAL_BROWSER_EXECUTABLE ? undefined : 'chrome',
  executablePath: process.env.PAYPAL_BROWSER_EXECUTABLE,
  headless: process.env.PAYPAL_HEADLESS === '1',
  observationSeconds,
});
const report = {
  startedAt: new Date().toISOString(), browser: browser.version(), presetSource,
  headless: process.env.PAYPAL_HEADLESS === '1',
  coverage: '真实 PayPal SDK，模拟购物车及地址接口。折叠屏覆盖外屏及展开尺寸，铰链、屏幕姿态、刘海安全区和真机浏览器待独立验收。',
  results: [],
};

async function measureFrames(page) {
  const measurements = [];
  for (const iframe of await page.locator('[data-provider-payment] iframe').all()) {
    if (!await iframe.isVisible()) continue;
    const outer = await iframe.boundingBox();
    const frame = await (await iframe.elementHandle()).contentFrame();
    assert.ok(frame, '支付 iframe 尚未连接');
    const inner = await frame.evaluate(() => {
      const input = document.querySelector('input');
      const button = document.querySelector('.paypal-button, [role="button"]');
      const element = input || button;
      const rect = element?.getBoundingClientRect();
      return {
        width: innerWidth, height: innerHeight, dpr: devicePixelRatio,
        documentWidth: document.documentElement.clientWidth,
        documentHeight: document.documentElement.clientHeight,
        control: element?.tagName,
        bounds: rect ? { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, height: rect.height } : null,
      };
    });
    measurements.push({ title: await iframe.getAttribute('title'), outer, inner });
  }
  return measurements;
}

async function verifyControlPixels(host, method, screenshotPath) {
  await host.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const bounds = await host.boundingBox();
  const screenshot = await host.screenshot({ path: screenshotPath });
  const { data, info } = await sharp(screenshot)
    .resize({ width: Math.round(bounds.width) })
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const isControlPixel = (x, y) => {
    const index = (y * info.width + x) * info.channels;
    const [red, green, blue] = data.subarray(index, index + 3);
    if (method === 'ppcp') return red > 200 && green > 130 && blue < 120;
    return Math.max(red, green, blue) < 245;
  };
  let bottomCoverage = 0;
  // SDK 的外层可能保留行盒间隙，检查实际 48px 控件底边。
  for (let y = 44; y < Math.min(info.height, 50); y++) {
    let colored = 0;
    for (let x = 4; x < info.width - 4; x++) colored += Number(isControlPixel(x, y));
    bottomCoverage = Math.max(bottomCoverage, colored / (info.width - 8));
  }
  assert.ok(bottomCoverage > 0.7, '控件底边像素不完整，可能仍有裁切或缩放');
  return { screenshot: screenshotPath, bottomCoverage };
}

const cases = [];
for (const preset of presets) {
  if (process.env.PAYPAL_DEVICE_FILTER && !preset.name.includes(process.env.PAYPAL_DEVICE_FILTER)) continue;
  const modes = preset.landscapeOnly
    ? [{ name: 'landscape', width: preset.width, height: preset.height }]
    : [
      { name: 'portrait', width: preset.width, height: preset.height },
      { name: 'landscape', width: preset.height, height: preset.width },
    ];
  if (preset.unfolded) {
    modes.push(
      { name: 'unfolded-portrait', width: preset.unfolded[0], height: preset.unfolded[1] },
      { name: 'unfolded-landscape', width: preset.unfolded[1], height: preset.unfolded[0] },
    );
  }
  for (const mode of modes) {
    if (process.env.PAYPAL_MODE_FILTER && mode.name !== process.env.PAYPAL_MODE_FILTER) continue;
    cases.push({ preset, mode });
  }
}
let reportWrite = Promise.resolve();
report.expectedChecks = cases.length * 2;
report.workers = workers;
report.observationSeconds = observationSeconds;
async function runCases() {
  while (cases.length) {
    const { preset, mode } = cases.shift();
      const context = await browser.newContext({
        baseURL, viewport: { width: mode.width, height: mode.height },
        screen: { width: mode.width, height: mode.height },
        deviceScaleFactor: preset.dpr, isMobile: !preset.desktop, hasTouch: !preset.desktop,
        userAgent: userAgent(preset, browser.version()),
      });
      await context.addInitScript(() => {
        localStorage.setItem('wokiee-newsletter-dismissed-at', String(Date.now()));
      });
      await context.route('**/api/account/session', route => route.fulfill({ json: { user: null } }));
      await context.route('**/api/account/countries', route => route.fulfill({
        json: { countries: { US: 'United States' }, states: { US: { NY: 'New York' } } },
      }));
      // 使用真实 SDK，购物车写入及支付提交在当前独立测试会话中拦截。
      await context.route('**/api/checkout', route => {
        const data = route.request().postDataJSON();
        if (['paypalCreateOrder', 'placeOrder'].includes(data?.action)) {
          return route.fulfill({ status: 409, json: { message: '设备显示验收禁止提交付款' } });
        }
        return route.fulfill({
          json: data ? cart : { billing_address: address, shipping_address: address, __experimentalCart: cart },
        });
      });
      try {
        for (const method of ['ppcp', 'ppcp_card']) {
          const page = await context.newPage();
          page.setDefaultTimeout(25000);
          const slug = `${preset.name}-${mode.name}-${method}`.toLowerCase().replaceAll(/[^a-z0-9-]/g, '-');
          const result = {
            device: preset.name, mode: mode.name, width: mode.width, height: mode.height,
            dpr: preset.dpr, method, status: 'FAIL', frames: [],
            timeline: [], events: [],
          };
          const openedAt = Date.now();
          page.on('framenavigated', frame => {
            if (frame !== page.mainFrame()) result.events.push({
              elapsedMs: Date.now() - openedAt, type: 'frame-navigation', url: frame.url().split('?')[0],
            });
          });
          try {
            await page.goto('/checkout?step=delivery', { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.locator('[data-delivery-form] button[type="submit"]').click();
            await page.locator(`[name="payment_method"][value="${method}"]`).check();
            await page.locator('[data-payment-form] button[type="submit"]').click();
            const provider = page.locator('[data-provider-payment]');
            await provider.waitFor({ state: 'visible' });
            if (method === 'ppcp_card') {
              await provider.getByRole('button', { name: 'Pay now', exact: true }).waitFor();
            } else {
              await provider.locator('iframe').first().waitFor({ state: 'visible' });
            }
            // 首轮就绪后继续完整观察，防止 SDK 后续重绘退化被首帧通过掩盖。
            const deadline = Date.now() + 5000;
            do {
              result.frames = await measureFrames(page);
              if (result.frames.length === (method === 'ppcp_card' ? 4 : 1) &&
                result.frames.every(({ outer, inner }) =>
                  Math.abs(outer.width - inner.width) <= 2 && Math.abs(outer.height - inner.height) <= 2 &&
                  inner.bounds && inner.bounds.bottom <= inner.height + 1)) break;
              await page.waitForTimeout(250);
            } while (Date.now() < deadline);
            await provider.scrollIntoViewIfNeeded();
            const observationStartedAt = Date.now();
            let nextScreenshot = 0;
            do {
              const elapsedMs = Date.now() - observationStartedAt;
              let sample;
              try {
                const frames = await measureFrames(page);
                const valid = frames.length === (method === 'ppcp_card' ? 4 : 1) &&
                  frames.every(({ outer, inner }) =>
                    Math.abs(outer.width - inner.width) <= 2 && Math.abs(outer.height - inner.height) <= 2 &&
                    inner.bounds && inner.bounds.y >= -1 && inner.bounds.bottom <= inner.height + 1 &&
                    inner.bounds.x >= -1 && inner.bounds.right <= inner.width + 1);
                sample = { elapsedMs, valid, frames };
                result.frames = frames;
              } catch (error) {
                sample = { elapsedMs, valid: false, error: error.message };
              }
              result.timeline.push(sample);
              if (elapsedMs >= nextScreenshot || (!sample.valid && !result.firstInvalidScreenshot)) {
                const screenshot = `${outputDirectory}/${slug}-at-${Math.round(elapsedMs)}ms.png`;
                // 固定视口截图不会为了定位控件而滚动页面。
                await page.screenshot({ path: screenshot });
                sample.screenshot = screenshot;
                if (!sample.valid) result.firstInvalidScreenshot ||= screenshot;
                nextScreenshot = elapsedMs + 10000;
              }
              if (elapsedMs >= observationSeconds * 1000) break;
              await page.waitForTimeout(Math.min(1000, observationSeconds * 1000 - elapsedMs));
            } while (true);
            assert.ok(result.timeline.every(sample => sample.valid), '持续观察期间支付控件发生尺寸失配或裁切');
            result.page = await page.evaluate(() => ({
              width: innerWidth, dpr: devicePixelRatio, scrollWidth: document.documentElement.scrollWidth,
              touchPoints: navigator.maxTouchPoints, scale: visualViewport.scale,
            }));
            assert.ok(Math.abs(result.page.dpr - preset.dpr) < 0.001, '设备 DPR 与预设不一致');
            assert.equal(result.page.width, mode.width, '页面视口与预设不一致');
            assert.ok(result.page.scrollWidth <= mode.width, '页面发生横向溢出');
            assert.equal(result.frames.length, method === 'ppcp_card' ? 4 : 1, '支付 iframe 数量异常');
            for (const { title, outer, inner } of result.frames) {
              assert.ok(Math.abs(outer.width - inner.width) <= 2, `${title} 内外宽度失配`);
              assert.ok(Math.abs(outer.height - inner.height) <= 2, `${title} 内外高度失配`);
              assert.ok(inner.bounds, `${title} 缺少支付控件`);
              assert.ok(inner.bounds.y >= -1 && inner.bounds.bottom <= inner.height + 1, `${title} 控件竖向裁切`);
              assert.ok(inner.bounds.x >= -1 && inner.bounds.right <= inner.width + 1, `${title} 控件横向裁切`);
            }
            if (method === 'ppcp_card') {
              for (const iframe of await provider.locator('iframe').all()) {
                if (!await iframe.isVisible()) continue;
                const frame = await (await iframe.elementHandle()).contentFrame();
                await iframe.evaluate(element => element.closest('.checkout-paypal-field > div').scrollIntoView({ block: 'center', behavior: 'instant' }));
                await page.waitForTimeout(100);
                const bounds = await iframe.boundingBox();
                if (preset.desktop) await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + 24);
                else await page.touchscreen.tap(bounds.x + bounds.width / 2, bounds.y + 24);
                await page.waitForTimeout(100);
                assert.equal(await frame.evaluate(() => document.activeElement?.tagName), 'INPUT');
              }
            }
            result.visualChecks = [];
            const controlHosts = method === 'ppcp_card'
              ? provider.locator('.checkout-paypal-field > div')
              : provider.locator('iframe').first();
            let controlIndex = 0;
            for (const host of await controlHosts.all()) {
              result.visualChecks.push(await verifyControlPixels(
                host, method, `${outputDirectory}/${slug}-control-${controlIndex++}.png`,
              ));
            }
            if (process.env.PAYPAL_VERIFY_DPR_SWITCH === '1' && preset.name === 'iPhone 16' && mode.name === 'portrait') {
              const session = await context.newCDPSession(page);
              result.dprSwitches = [];
              for (const dpr of [1, 2.625, 3]) {
                await session.send('Emulation.setDeviceMetricsOverride', {
                  width: mode.width, height: mode.height, deviceScaleFactor: dpr, mobile: true,
                });
                await page.waitForTimeout(300);
                const frames = await measureFrames(page);
                assert.ok(Math.abs(await page.evaluate(() => devicePixelRatio) - dpr) < 0.001);
                for (const { title, outer, inner } of frames) {
                  assert.ok(Math.abs(outer.width - inner.width) <= 2, `${title} 切换 DPR 后宽度失配`);
                  assert.ok(Math.abs(outer.height - inner.height) <= 2, `${title} 切换 DPR 后高度失配`);
                  assert.ok(inner.bounds.bottom <= inner.height + 1, `${title} 切换 DPR 后控件裁切`);
                }
                const pixels = await verifyControlPixels(
                  controlHosts.first(), method, `${outputDirectory}/${slug}-dpr-${dpr}.png`,
                );
                result.dprSwitches.push({ dpr, frames, pixels });
              }
              await session.detach();
            }
            result.status = 'PASS';
          } catch (error) {
            result.error = error.message;
            result.checkoutStatus = await page.locator('[data-checkout-status]').textContent().catch(() => '');
          } finally {
            result.screenshot = `${outputDirectory}/${slug}.png`;
            await page.screenshot({ path: result.screenshot, fullPage: true }).catch(error => {
              result.screenshotError = error.message;
            });
            report.results.push(result);
            const snapshot = JSON.stringify(report, null, 2);
            reportWrite = reportWrite.then(() => writeFile(`${outputDirectory}/results.json`, snapshot));
            await reportWrite;
            console.log(`${result.status} ${preset.name} ${mode.name} ${mode.width}x${mode.height} DPR ${preset.dpr} ${method}${result.error ? ` ${result.error.split('\n')[0]}` : ''}`);
            await page.close();
          }
        }
      } finally {
        await context.close();
      }
  }
}
try {
  assert.ok(cases.length, '设备筛选条件没有匹配到验收项');
  const completedWorkers = await Promise.allSettled(Array.from({ length: workers }, () => runCases()));
  for (const result of completedWorkers) if (result.status === 'rejected') throw result.reason;
  assert.equal(report.results.length, report.expectedChecks, '验收项未全部完成');
} finally {
  report.finishedAt = new Date().toISOString();
  await writeFile(`${outputDirectory}/results.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
const failures = report.results.filter(result => result.status !== 'PASS');
console.log(`完成 ${report.results.length} 项，失败 ${failures.length} 项，报告 ${outputDirectory}/results.json`);
if (failures.length) process.exitCode = 1;
