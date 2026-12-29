import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const baseURL = process.env.STOREFRONT_URL || 'http://127.0.0.1:4322';
const errors = [];
const countries = {
  CN: 'China', US: 'United States (US)', CA: 'Canada', GB: 'United Kingdom (UK)',
  DE: 'Germany', SE: 'Sweden', NO: 'Norway', CH: 'Switzerland', IS: 'Iceland',
  FR: 'France', AR: 'Argentina', AU: 'Australia', AT: 'Austria', BE: 'Belgium',
  BR: 'Brazil', AX: 'Åland Islands', CI: "Côte d'Ivoire", JP: 'Japan', KP: 'North Korea',
};
const states = { CN: { GD: 'Guangdong / 广东', BJ: 'Beijing / 北京' }, US: { CA: 'California', NY: 'New York' }, CA: { ON: 'Ontario', QC: 'Quebec' }, GB: [], FR: [] };
const initial = { id: 'sample', label: 'Home', first_name: 'Sample', last_name: 'Customer', company: '', country: 'CN', state: 'GD', city: 'Shenzhen', address_1: 'Sample Street', address_2: '', postcode: '518000', phone: '123456789' };
const collator = new Intl.Collator('en', { sensitivity: 'base' });

try {
  for (const width of [1440, 390, 320]) {
    const context = await browser.newContext({ baseURL, viewport: { width, height: 1000 }, hasTouch: width < 600, ignoreHTTPSErrors: true });
    let book = { version: 1, addresses: [{ ...initial }], shipping: 'sample', billing: 'sample' };
    let saved;
    await context.route('**/api/account/**', async (route) => {
      const action = new URL(route.request().url()).pathname.split('/').at(-1);
      let response;
      if (action === 'session') response = { user: { id: 1, email: 'test@example.test', display_name: 'Sample' } };
      if (action === 'countries') response = { countries, states };
      if (action === 'addresses') response = book;
      if (action === 'address') {
        saved = route.request().postDataJSON();
        const address = { ...saved, id: saved.id || 'new' };
        book = { version: book.version + 1, addresses: [address], shipping: address.id, billing: address.id };
        response = book;
      }
      await route.fulfill({ json: response });
    });
    await context.route('**/api/cart', (route) => route.fulfill({ json: { cart: { total: '$0', subtotal: '$0', discountTotal: '$0', appliedCoupons: [], contents: { itemCount: 0, nodes: [] } } } }));
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/account/addresses');
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit address' });
    const country = dialog.getByRole('combobox', { name: 'Country / region', exact: true });
    const state = dialog.getByRole('combobox', { name: 'State / province', exact: true });
    assert.equal(await country.inputValue(), 'China');
    assert.equal(await state.inputValue(), 'Guangdong / 广东');
    await country.click();
    const options = dialog.locator('.address-select-panel:not([hidden]) [role="option"]');
    const codes = await options.evaluateAll((nodes) => nodes.map((node) => node.dataset.value));
    assert.deepEqual(codes.slice(0, 11), ['IS', 'NO', 'CH', 'DE', 'SE', 'BE', 'GB', 'CA', 'US', 'AT', 'FR']);
    const otherNames = codes.slice(11).map((code) => countries[code]);
    assert.deepEqual(otherNames, [...otherNames].sort(collator.compare));
    const countryFlags = await options.evaluateAll((nodes) => nodes.map((node) => {
      const flag = node.querySelector('.address-select-flag');
      return { code: node.dataset.value, hidden: flag.hidden, background: flag.style.backgroundImage };
    }));
    assert.ok(countryFlags.every((flag) => !flag.hidden && flag.background.startsWith('url(')));
    await country.fill('cote');
    assert.equal(await options.count(), 1, '搜索应忽略重音');
    await country.fill('zzzzzz');
    await dialog.locator('.address-select-empty:visible').waitFor();
    await country.press('Escape');
    assert.equal(await dialog.isVisible(), true, '第一次 Escape 只关闭下拉框');
    assert.equal(await country.inputValue(), 'China');
    await country.fill('united states');
    await country.press('Enter');
    assert.equal(await dialog.locator('[name="country"]').inputValue(), 'US');
    assert.equal(await dialog.locator('[name="state"]').inputValue(), '', '换国家应清空旧省份');
    await state.fill('new y');
    await state.press('Enter');
    assert.equal(await dialog.locator('[name="state"]').inputValue(), 'NY');
    await state.fill('not a province');
    await state.press('Tab');
    assert.equal(await state.inputValue(), 'New York', '未选中的搜索词不应覆盖已存省份');
    await country.fill('CN');
    await options.filter({ hasText: 'China' }).click();
    await state.fill('广东');
    if (width < 600) await dialog.locator('[role="option"][data-value="GD"]').tap();
    else await dialog.locator('[role="option"][data-value="GD"]').click();
    assert.equal(await dialog.locator('[name="state"]').inputValue(), 'GD');
    await country.fill('France');
    await country.press('ArrowDown');
    await country.press('Enter');
    assert.equal(await dialog.locator('[name="country"]').inputValue(), 'FR');
    assert.equal(await dialog.getByRole('combobox', { name: 'State / province' }).count(), 0);
    await dialog.locator('[name="state"]').fill('Île-de-France');
    await country.fill('CA');
    await dialog.locator('[role="option"][data-value="CA"]').click();
    await state.fill('ON');
    await state.press('Enter');
    await country.click();
    const panel = country.locator('xpath=../following-sibling::div');
    await panel.waitFor();
    const panelBounds = await panel.boundingBox();
    const dialogBounds = await dialog.boundingBox();
    assert.ok(panelBounds.y >= dialogBounds.y && panelBounds.y + panelBounds.height <= dialogBounds.y + dialogBounds.height + 1, '下拉面板应在弹窗范围内');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await page.screenshot({ path: `.astro/address-dropdown-${width}.png`, fullPage: true });
    const flagUrl = await country.locator('..').locator('.address-select-flag').evaluate((node) => node.style.backgroundImage.slice(5, -2));
    assert.equal(await page.evaluate(async (url) => {
      const image = new Image();
      image.src = url;
      try { await image.decode(); return image.naturalWidth > 0; } catch { return false; }
    }, flagUrl), true, '国旗资源应正常加载');
    await country.press('Escape');
    await dialog.getByRole('button', { name: 'Save address', exact: true }).click();
    await page.locator('#account-status').getByText('Address saved.', { exact: true }).waitFor();
    assert.equal(saved.country, 'CA');
    assert.equal(saved.state, 'ON');
    assert.equal(saved.default_shipping, true);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await country.waitFor();
    assert.equal(await country.inputValue(), 'Canada');
    assert.equal(await state.inputValue(), 'Ontario');
    await page.keyboard.press('Escape');
    assert.equal(await dialog.isVisible(), false, '无展开下拉框时 Escape 关闭弹窗');
    await page.getByRole('button', { name: 'Add address', exact: true }).click();
    const add = page.getByRole('dialog', { name: 'Add address' });
    const newCountry = add.getByRole('combobox', { name: 'Country / region', exact: true });
    await newCountry.waitFor();
    assert.equal(await newCountry.inputValue(), '');
    await newCountry.fill('China');
    await newCountry.press('Tab');
    assert.equal(await add.locator('[name="country"]').inputValue(), 'CN');
    assert.equal(await add.getByRole('combobox', { name: 'State / province', exact: true }).evaluate((node) => node.checkValidity()), false);
    await add.getByRole('button', { name: 'Cancel', exact: true }).click();
    console.log(`PASS ${width}px 新增/编辑回填、HDI/字母排序、国旗加载、搜索/重音/中文/代码、键盘/触屏、国家联动、自由输入、提交代码、必填和弹窗布局`);
    await context.close();
  }
  assert.deepEqual(errors, [], '浏览器无脚本错误');
} finally {
  await browser.close();
}
