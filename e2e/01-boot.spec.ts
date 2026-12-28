import { test, expect } from '@playwright/test';
import { bootCleanWorkbench, regionTabs } from './support/workbench';
import { installGridMock } from './support/gridMock';

test.describe('Boot', () => {
  test('shell renders its core chrome', async ({ page }) => {
    await bootCleanWorkbench(page);

    // Shell root + left rail.
    await expect(page.locator('.aw-root')).toHaveCount(1);
    await expect(page.locator('[data-zone-shell="rail"]')).toHaveCount(1);

    // Top bar widget zones.
    await expect(page.locator('[data-zone="top.left"]')).toHaveCount(1);
    await expect(page.locator('[data-zone="top.right"]')).toHaveCount(1);

    // Default dock: Signal Grid pane header + Block Editor tab.
    await expect(regionTabs(page, 'main').filter({ hasText: 'Signal Grid' })).toHaveCount(1);
    await expect(regionTabs(page, 'bottom').filter({ hasText: 'Block Editor' })).toHaveCount(1);

    // Navigation rail is populated.
    await expect(page.locator('[data-nav-entry]').first()).toBeVisible();
  });

  test('shows the grid name when the device has no live preset query', async ({ page }) => {
    await installGridMock(page);
    let failGrid = false;
    await page.route('**/api/preset/grid', (route) =>
      failGrid ? route.fulfill({ status: 503, json: { error: 'grid unavailable' } }) : route.fallback()
    );
    await page.route('**/api/device', (route) =>
      route.fulfill({
        json: {
          model: 'Axe-Fx II XL',
          modelId: 6,
          apiVersion: 2,
          port: 'mock',
          capabilities: { slotModel: 'grid', presets: { liveQuery: false } }
        }
      })
    );
    await bootCleanWorkbench(page);
    await expect(page.locator('.axis-preset .preset-name')).toHaveText('MOCK ROUTE');
    await expect(page.locator('.axis-preset .preset-num')).toHaveText('---');

    failGrid = true;
    await page.locator('.axis-preset .preset-arrow').last().click();
    await page.locator('.rowwrap .row').first().click();
    await expect(page.locator('.axis-preset .preset-name')).toHaveText('—');
  });

  test('indexes stored XL names without offering preset selection', async ({ page }) => {
    await installGridMock(page);
    let selects = 0;
    await page.route('**/api/preset/select', (route) => {
      selects++;
      return route.fulfill({ json: { ok: false } });
    });
    await page.route('**/api/preset/locations', (route) => route.fulfill({
      json: { count: 2, locations: [
        { location: 0, code: '001', name: 'First', isEmpty: false },
        { location: 767, code: '768', name: 'Last', isEmpty: false }
      ] }
    }));
    await page.route('**/api/device', (route) => route.fulfill({
      json: {
        model: 'Axe-Fx II XL', modelId: 6, apiVersion: 2, port: 'mock',
        capabilities: {
          slotModel: 'grid',
          presets: { count: 768, addressing: 'numeric', canRename: false, canSelect: false, canScanNames: true, canDeepScan: false, liveQuery: false }
        }
      }
    }));
    await bootCleanWorkbench(page);
    await page.evaluate(() => localStorage.removeItem('axs.lib.built'));
    await page.reload();
    await expect(page.locator('.cp .sub').first()).toContainText('preset names');
    await page.getByRole('button', { name: 'Build cache' }).click();
    await expect.poll(() => page.evaluate(() => {
      const entries = JSON.parse(localStorage.getItem('axs.lib.cache') || '[]');
      return entries.find((entry: { number: number }) => entry.number === 767);
    })).toMatchObject({ name: 'Last', nameOnly: true });
    await expect(page.locator('.axis-preset .preset-arrow').first()).toBeDisabled();
    await page.locator('.axis-preset .preset-main').click();
    await page.getByPlaceholder('Type a preset number, then Enter…').fill('767');
    await expect(page.locator('.rowwrap .row')).toContainText('Last');
    await page.locator('.rowwrap .row').click();
    expect(selects).toBe(0);
  });

  test('navigates XL presets from an explicit selection and refreshes the grid', async ({ page }) => {
    await installGridMock(page);
    const selections: number[] = [];
    await page.route('**/api/device', (route) => route.fulfill({
      json: {
        model: 'Axe-Fx II XL', modelId: 6, apiVersion: 2, port: 'mock',
        capabilities: {
          slotModel: 'grid', backupDump: false,
          presets: { count: 768, addressing: 'numeric', canRename: false, canSelect: true, canScanNames: true, canDeepScan: false, liveQuery: false }
        }
      }
    }));
    await page.route('**/api/preset/select', (route) => {
      const { number } = route.request().postDataJSON() as { number: number };
      selections.push(number);
      return route.fulfill({ json: { ok: true, number, confirmed: false } });
    });
    await page.route('**/api/preset/grid', (route) => route.fulfill({
      json: { model: 'axe2xl', name: selections.length ? `Grid ${selections.at(-1)}` : 'Initial', crcValid: false, rows: 4, cols: 12, scenes: [], cells: [] }
    }));
    await bootCleanWorkbench(page);
    await expect(page.locator('.axis-preset .preset-name')).toHaveText('Initial');
    await page.locator('.axis-preset .preset-arrow').last().click();
    expect(selections).toEqual([]);
    await page.getByPlaceholder('Type a preset number, then Enter…').fill('130');
    await page.locator('.rowwrap .row').first().click();
    await expect(page.locator('.axis-preset .preset-name')).toHaveText('Grid 130');
    await expect(page.locator('.axis-preset .preset-num')).toHaveText('---');
    await expect(page.getByText('Preset change sent without acknowledgement')).toBeVisible();
    await page.locator('.axis-preset .preset-arrow').last().click();
    await expect(page.locator('.axis-preset .preset-name')).toHaveText('Grid 131');
    expect(selections).toEqual([130, 131]);
    await page.locator('.axis-preset .preset-main').click();
    await page.getByPlaceholder('Type a preset number, then Enter…').fill('767');
    await page.locator('.rowwrap .row').first().click();
    await expect(page.locator('.axis-preset .preset-name')).toHaveText('Grid 767');
    await page.locator('.axis-preset .preset-arrow').last().click();
    await page.waitForTimeout(300);
    expect(selections).toEqual([130, 131, 767]);
  });

  test('tracks the active XL preset and refreshes its grid after device-side changes', async ({ page }) => {
    await installGridMock(page);
    let active = 2;
    let scans = 0;
    const selections: number[] = [];
    const nameReads: number[] = [];
    const gridReads: number[] = [];
    await page.route('**/api/device', (route) => route.fulfill({
      json: {
        model: 'Axe-Fx II XL', modelId: 6, apiVersion: 2, port: 'mock',
        capabilities: {
          slotModel: 'grid', backupDump: false,
          presets: { count: 768, addressing: 'numeric', canRename: false, canSelect: true, canScanNames: true, canReadStoredName: true, canDeepScan: false, liveQuery: true }
        }
      }
    }));
    await page.route('**/api/preset', (route) =>
      route.fulfill({ json: { number: active, name: `Preset ${active}` } }));
    await page.route('**/api/preset/grid', (route) => {
      gridReads.push(active);
      return route.fulfill({
        json: { model: 'axe2xl', name: `Preset ${active}`, crcValid: false, rows: 4, cols: 12, scenes: [], cells: [] }
      });
    });
    await page.route('**/api/preset/select', (route) => {
      const { number } = route.request().postDataJSON() as { number: number };
      selections.push(number);
      active = number;
      return route.fulfill({ json: { ok: true, confirmed: false } });
    });
    await page.route('**/api/preset/locations', (route) => {
      scans++;
      return route.fulfill({ json: { count: 0, locations: [] } });
    });
    await page.route(/\/api\/presets\/\d+$/, (route) => {
      const n = Number(new URL(route.request().url()).pathname.split('/').at(-1));
      nameReads.push(n);
      return route.fulfill({ json: { number: n, name: `Preset ${n}` } });
    });
    await bootCleanWorkbench(page);
    await expect(page.locator('.axis-preset .preset-num')).toHaveText('002');
    await expect(page.locator('.axis-preset .preset-name')).toHaveText('Preset 2');
    await page.locator('.axis-preset .preset-arrow').last().click();
    await expect(page.locator('.axis-preset .preset-num')).toHaveText('003');
    expect(selections).toEqual([3]);

    active = 130;
    await expect(page.locator('.axis-preset .preset-num')).toHaveText('130', { timeout: 20000 });
    await expect(page.locator('.axis-preset .preset-name')).toHaveText('Preset 130');
    await expect.poll(() => gridReads.includes(130), { timeout: 20000 }).toBe(true);
    await expect.poll(() => nameReads.includes(130), { timeout: 20000 }).toBe(true);
    expect(scans).toBe(0);
    expect(selections).toEqual([3]);
  });

  test('shows XL block parameters without offering edits', async ({ page }) => {
    await installGridMock(page);
    const writes: string[] = [];
    let modifierState: 'assigned' | 'none' | 'error' = 'assigned';
    await page.route('**/api/device', (route) => route.fulfill({
      json: {
        model: 'Axe-Fx II XL', modelId: 6, apiVersion: 2, port: 'mock',
        capabilities: { slotModel: 'grid', blockParamsReadOnly: true, paramsWithoutPack: true, blockState: true,
          modifiers: { model: false, bind: false, read: true }, presets: { liveQuery: false } }
      }
    }));
    await page.route('**/api/preset/blocks/100/params**', (route) => route.fulfill({
      json: {
        block: 'PEQ 1', slug: 'peq', page: -1, type: { value: 48, name: 'BRIT BROWN' }, activeChannel: 'X', bypassed: true,
        named: [{ id: 1, name: 'Gain', value: 3.63, norm: 0.5, unit: 'dB', modifierAssignable: true }],
        enums: [
          { id: 2, name: 'Bypass', value: 1, options: [{ value: 1, label: 'Bypassed' }] },
          { id: 4, name: 'Bypass Mode', value: 0, options: [{ value: 0, label: 'THRU' }, { value: 1, label: 'MUTE OUT' }] }
        ],
        blockState: { sceneIgnore: null, bypassMode: { paramId: 4, value: 0, options: [{ value: 0, label: 'THRU', muting: false }, { value: 1, label: 'MUTE OUT', muting: true }] } },
        unavailableParams: [{ id: 3, name: 'Unknown' }]
      }
    }));
    await page.route('**/api/preset/blocks/100/params/1/modifier', (route) => route.fulfill(
      modifierState === 'error' ? { status: 503, json: { error: 'Device unavailable' } } :
      { json: { fields: modifierState === 'none' ? [{ value: 0, label: 'NONE' }] : [
        { value: 10, label: 'EXTRN 1' }, { value: 0, label: '0.00' }, { value: 65534, label: '10.00' },
        { value: 0, label: '0.0 %' }, { value: 32767, label: '50.0 %' }, { value: 65534, label: '100.0 %' },
        { value: 32767, label: '50.0 %' }, { value: 0, label: '0 ms' }, { value: 100, label: '' },
        { value: 1, label: '' }, { value: 0, label: '' }, { value: 0, label: '' }, { value: 0, label: '' },
        { value: 32767, label: '1.000' }, { value: 32767, label: '0.0 %' }
      ] } }
    ));
    await page.route('**/api/**', (route) => {
      if (route.request().method() === 'GET') return route.fallback();
      const path = new URL(route.request().url()).pathname;
      if (path.startsWith('/api/store/')) return route.fulfill({ json: { ok: true } });
      writes.push(`${route.request().method()} ${path}`);
      return route.fulfill({ status: 403, json: { error: 'Unexpected write' } });
    });
    await bootCleanWorkbench(page);
    await page.locator('[data-idx="0,0"].cell.block').click({ position: { x: 6, y: 6 } });
    await expect(page.getByRole('status').filter({ hasText: 'Read only' })).toContainText('Unsupported: Unknown');
    await expect(page.locator('[data-be-head]')).toBeVisible();
    await expect(page.locator('[data-be-type]')).toContainText('BRIT BROWN');
    await expect(page.locator('[data-be-type]')).toBeDisabled();
    const gain = page.locator('[data-be-key="k1"]').first();
    await expect(gain).toBeVisible();
    await expect(gain).toHaveAttribute('aria-disabled', 'true');
    await expect(gain).toContainText('Gain');
    await expect(gain).toContainText('3.63');
    const knob = gain.getByRole('slider');
    await expect(knob).toHaveAttribute('aria-valuenow', '50');
    await expect(knob).toHaveAttribute('aria-valuetext', '3.63 dB');
    await knob.focus();
    await knob.press('ArrowUp');
    await expect(knob).toHaveAttribute('aria-valuenow', '50');
    await expect(page.locator('[data-be-engaged]')).toBeDisabled();
    await expect(page.locator('[data-be-engaged]')).toContainText('Bypassed');
    await expect(page.locator('[data-be-bypass-mode]')).toContainText('Thru');
    await expect(page.locator('[data-be-bypass-mode]')).toHaveAttribute('aria-disabled', 'true');
    await gain.hover();
    await gain.getByRole('button', { name: 'View modifier for Gain' }).click();
    const modifier = page.locator('[data-screen-label="Modifier Editor"].flyout');
    await expect(modifier).toContainText('EXTRN 1');
    await expect(modifier).toContainText('10.00');
    await expect(modifier).toContainText('Illustrative curve');
    await expect(modifier).not.toContainText('Clear');
    await modifier.getByText('EXTRN 1').click();
    const start = modifier.locator('.knob').filter({ hasText: 'Start' });
    await start.locator('.kbox').dragTo(modifier.locator('.graph'));
    await expect(start).toContainText('0.0 %');
    await modifier.getByLabel('Close modifier').click();
    modifierState = 'none';
    await gain.hover();
    await gain.getByRole('button', { name: 'View modifier for Gain' }).click();
    await expect(modifier).toContainText('No modifier assigned');
    await expect(modifier).not.toContainText('100.0 %');
    await modifier.getByLabel('Close modifier').click();
    modifierState = 'error';
    await gain.hover();
    await gain.getByRole('button', { name: 'View modifier for Gain' }).click();
    await expect(modifier).toContainText("Couldn't read this modifier");
    await expect(modifier).not.toContainText('EXTRN 1');
    await modifier.getByLabel('Close modifier').click();
    expect(writes).toEqual([]);
  });

  test('shows the read-only wah sweep without inventing pedal position', async ({ page }) => {
    await installGridMock(page);
    const writes: string[] = [];
    await page.route('**/api/device', (route) => route.fulfill({ json: {
      model: 'Axe-Fx II XL', modelId: 6, apiVersion: 2, port: 'mock',
      capabilities: { slotModel: 'grid', blockParamsReadOnly: true, paramsWithoutPack: true, blockVisuals: true, presets: { liveQuery: false } }
    } }));
    await page.route('**/api/preset/blocks/100/params**', (route) => route.fulfill({ json: {
      block: 'Wah 1', slug: 'wah', page: -1, type: null,
      named: [
        { id: 1, name: 'Frequency Min', value: 400, norm: 0.6, unit: 'Hz' },
        { id: 2, name: 'Frequency Max', value: 2000, norm: 0.6, unit: 'Hz' },
        { id: 3, name: 'Resonance', value: 5.74, norm: 0.57 }
      ],
      enums: [],
      visuals: [{ key: 'response', kind: 'response', title: 'Wah response', mode: 'wah', roles: { freqStart: 1, freqStop: 2, q: 3 } }]
    } }));
    await page.route('**/api/**', (route) => {
      if (route.request().method() === 'GET') return route.fallback();
      const path = new URL(route.request().url()).pathname;
      if (path.startsWith('/api/store/')) return route.fulfill({ json: { ok: true } });
      writes.push(`${route.request().method()} ${path}`);
      return route.fulfill({ status: 403, json: { error: 'Unexpected write' } });
    });
    await bootCleanWorkbench(page);
    await page.locator('[data-idx="0,0"].cell.block').click({ position: { x: 6, y: 6 } });
    await expect(page.locator('[data-be-key="k1"]').first().getByRole('slider')).toHaveAttribute('aria-valuetext', '400 Hz');
    await expect(page.locator('[data-be-key="k2"]').first().getByRole('slider')).toHaveAttribute('aria-valuetext', '2000 Hz');
    const graph = page.locator('[data-be-key="graph:response"]').first();
    await expect(graph).toBeVisible();
    await expect(graph).toContainText('pedal position unavailable');
    expect(writes).toEqual([]);
  });

  test('no unexpected console errors beyond the ForgeFX connection failures', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(`PAGEERROR: ${err.message}`));

    await bootCleanWorkbench(page);
    await page.waitForTimeout(1500);

    // With no ForgeFX backend the `/api` proxy fails; the app surfaces these as
    // network/resource errors. Filter exactly those, then assert nothing else.
    const isBackendError = (text: string) =>
      /Failed to load resource/i.test(text) ||
      /net::ERR/i.test(text) ||
      /\b(500|502|503|504)\b/.test(text) ||
      /Internal Server Error/i.test(text) ||
      /\/api\b/.test(text) ||
      /forgefx/i.test(text) ||
      /fetch/i.test(text);

    const unexpected = errors.filter((e) => !isBackendError(e));
    expect(unexpected, `unexpected console errors:\n${unexpected.join('\n')}`).toEqual([]);
  });
});
