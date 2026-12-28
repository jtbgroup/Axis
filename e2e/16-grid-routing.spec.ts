import { test, expect, type Page } from '@playwright/test';
import { bootCleanWorkbench } from './support/workbench';
import { installGridMock, type GridMock } from './support/gridMock';

// AXIS-35 — grid cable-routing UX. Both flows are driven through the SignalGrid against a fully
// MOCKED backend (installGridMock) so no routing write ever reaches the operator's live FM3.

/** Centre of an element (viewport coords), or throw if it isn't laid out. */
async function centre(page: Page, selector: string): Promise<{ x: number; y: number }> {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`no bounding box for ${selector}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function bootConnectedGrid(page: Page): Promise<GridMock> {
  const mock = await installGridMock(page);
  await bootCleanWorkbench(page);
  // The mock drives the device to "ready" — wait for the seeded blocks to render.
  await expect(page.locator('.cell.block').first()).toBeVisible();
  await expect(page.locator('[data-idx="0,0"]')).toBeVisible();
  return mock;
}

test.describe('Grid cable routing (AXIS-35)', () => {
  test('multi-column cable drag connects the whole path in one gesture', async ({ page }) => {
    const mock = await bootConnectedGrid(page);

    // Drag PEQ 1's output port (row 0, col 0) all the way to the empty cell at row 0, col 3.
    // In between: PEQ 2 (a block, must be chained) and one empty cell (must get a shunt).
    const port = await centre(page, '[data-idx="0,0"] .port');
    const target = await centre(page, '[data-idx="0,3"]');

    await page.mouse.move(port.x, port.y);
    await page.mouse.down();
    await page.mouse.move(target.x, target.y, { steps: 12 });

    // Mid-drag the full planned path previews (dashed cables + a highlight on the new shunt cells).
    // (SVG paths report as "hidden" to Playwright's actionability check — assert presence instead.)
    await expect.poll(() => page.locator('.cbl-preview').count()).toBeGreaterThanOrEqual(3);
    await expect.poll(() => page.locator('.shunt-preview').count()).toBeGreaterThanOrEqual(2);

    await page.mouse.up();

    // The commit lays a shunt in the empty gap (col 2) AND the empty destination (col 3) — 1-indexed,
    // with UNIQUE shunt instance ids (the seed already uses instance 0), and adds only missing cables.
    await expect.poll(() => mock.cableWrites.length).toBeGreaterThanOrEqual(2);

    const shuntPlacements = mock.cellWrites.filter((c) => c.blockId >= 1024);
    expect(shuntPlacements.map((c) => `${c.row},${c.col}`).sort()).toEqual(['1,3', '1,4']);
    // distinct instance ids, none colliding with the existing shunt (1024)
    const ids = shuntPlacements.map((c) => c.blockId);
    expect(new Set(ids).size).toBe(2);
    expect(ids).not.toContain(1024);
    // PEQ 2 (the intermediate block) is chained through — never cleared or shunted over
    expect(mock.cellWrites.some((c) => c.row === 1 && c.col === 2 && c.blockId >= 1024)).toBe(false);

    // The first cable already existed; only the two missing hops should be recorded.
    const cables = mock.cableWrites.map((c) => `${c.srcRow},${c.srcCol}->${c.destRow}:${c.connect}`);
    expect(cables).not.toContain('1,1->1:true');
    expect(cables).toContain('1,2->1:true');
    expect(cables).toContain('1,3->1:true');
  });

  test('dropping a block onto a shunt replaces it and preserves its wiring', async ({ page }) => {
    const mock = await bootConnectedGrid(page);

    // Long-press Comp 1 (row 1, col 0) to pick it up, then drop it onto the SHUNT at row 2, col 1.
    // The shunt is fed from row 2 (Drive) and feeds row 2 (Delay) — that topology must move to Comp.
    const comp = await centre(page, '[data-idx="1,0"]');
    const shunt = await centre(page, '[data-idx="2,1"]');

    await page.mouse.move(comp.x, comp.y);
    await page.mouse.down();
    await page.waitForTimeout(480); // exceed the 380ms long-press → move mode
    await page.mouse.move(shunt.x, shunt.y, { steps: 12 });

    // The shunt under the pointer is highlighted as the replace target.
    await expect.poll(() => page.locator('.shunt-preview').count()).toBeGreaterThanOrEqual(1);

    await page.mouse.up();

    await expect.poll(() => mock.cellWrites.length).toBeGreaterThanOrEqual(3);

    // Comp's own cell is cleared (2,1 in 1-idx), the shunt cell is cleared (3,2), and Comp is placed
    // into the shunt's cell (3,2) — preserving position.
    const writes = mock.cellWrites.map((c) => `${c.row},${c.col}:${c.blockId}`);
    expect(writes).toContain('2,1:0'); // clear Comp's old cell
    expect(writes).toContain('3,2:0'); // clear the shunt
    expect(writes).toContain('3,2:300'); // place Comp (eid 300) into the shunt's cell

    // the shunt's input (from row 2 of col 1) and output (to row 2 of col 3) are re-wired onto Comp
    const cables = mock.cableWrites.map((c) => `${c.srcRow},${c.srcCol}->${c.destRow}:${c.connect}`);
    expect(cables).toContain('3,1->3:true'); // input:  (row2,col0)→(row2,col1)  1-indexed
    expect(cables).toContain('3,2->3:true'); // output: (row2,col1)→(row2,col2)  1-indexed
  });

  test('removes and reconnects an XL cable without touching hardware', async ({ page }) => {
    await installGridMock(page);
    const writes: { srcRow: number; srcCol: number; destRow: number; connect: boolean }[] = [];
    let connected = true;
    const caps = {
      slotModel: 'grid', grid: { rows: 4, cols: 12 }, gridRouting: true,
      gridCursorSelect: false, shuntBase: 200, blockParamsReadOnly: true, supportsSave: false,
    };
    await page.route('**/api/device', (route) => route.fulfill({ json: { model: 'axe2xl', modelId: 6, apiVersion: 2, capabilities: caps } }));
    await page.route('**/api/device/detect', (route) => route.fulfill({ json: { connected: true, modelId: 6, name: 'Axe-Fx II XL', short: 'II XL', gen: 2, supported: true, capabilities: caps } }));
    await page.route('**/api/preset/grid', (route) => route.fulfill({ json: {
      model: 'axe2xl', name: 'XL TEST', rows: 4, cols: 12, scenes: [], crcValid: false,
      cells: [
        { row: 0, col: 0, effectId: 106, name: 'Amp 1', isShunt: false, routeFlag: 0, fromRows: [] },
        { row: 0, col: 1, effectId: 108, name: 'Cab 1', isShunt: false, routeFlag: connected ? 1 : 0, fromRows: connected ? [0] : [] },
      ],
    } }));
    await page.route('**/api/preset/grid/cable', async (route) => {
      const body = route.request().postDataJSON() as { srcRow: number; srcCol: number; destRow: number; connect: boolean };
      writes.push(body);
      connected = body.connect;
      await route.fulfill({ json: { ok: true, acked: false } });
    });

    await bootCleanWorkbench(page);
    const cable = page.getByRole('button', { name: 'Remove connection' }).first();
    await expect(cable).toBeAttached();
    await cable.click({ force: true });
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).toEqual({ srcRow: 1, srcCol: 1, destRow: 1, connect: false });
    await expect(cable).toHaveCount(0);

    const port = await centre(page, '[data-idx="0,0"] .port');
    const target = await centre(page, '[data-idx="0,1"]');
    await page.mouse.move(port.x, port.y);
    await page.mouse.down();
    await page.mouse.move(target.x, target.y, { steps: 10 });
    await page.mouse.up();
    await expect.poll(() => writes.length).toBe(2);
    expect(writes[1]).toEqual({ srcRow: 1, srcCol: 1, destRow: 1, connect: true });
    await expect(page.getByRole('button', { name: 'Remove connection' }).first()).toBeAttached();
  });

  test('places and removes an XL block while its parameters stay read-only', async ({ page }) => {
    await installGridMock(page);
    const writes: { row: number; col: number; blockId: number }[] = [];
    let placed = false;
    let rejectWrite = false;
    const caps = {
      slotModel: 'grid', grid: { rows: 4, cols: 12 }, gridEdit: true, gridRouting: true,
      gridCursorSelect: false, shuntBase: 200, blockParamsReadOnly: true, paramsWithoutPack: true, supportsSave: false,
    };
    await page.route('**/api/device', (route) => route.fulfill({ json: { model: 'axe2xl', modelId: 6, apiVersion: 2, capabilities: caps } }));
    await page.route('**/api/device/detect', (route) => route.fulfill({ json: { connected: true, modelId: 6, name: 'Axe-Fx II XL', short: 'II XL', gen: 2, supported: true, capabilities: caps } }));
    await page.route('**/api/blocks', (route) => route.fulfill({ json: [
      { slug: 'pitch', name: 'Pitch 1', page: 130, instance: 1, paramCount: 1, typeCount: 0 },
      { slug: 'pitch', name: 'Pitch 2', page: 153, instance: 2, paramCount: 1, typeCount: 0 },
    ] }));
    await page.route('**/api/preset/grid', (route) => route.fulfill({ json: {
      model: 'axe2xl', name: 'XL TEST', rows: 4, cols: 12, scenes: [], crcValid: false,
      cells: placed ? [{ row: 0, col: 0, effectId: 153, name: 'Pitch 2', slug: 'pitch', isShunt: false, routeFlag: 0, fromRows: [] }] : [],
    } }));
    await page.route('**/api/preset/grid/cell', (route) => {
      const body = route.request().postDataJSON() as { row: number; col: number; blockId: number };
      writes.push(body);
      if (rejectWrite) return route.fulfill({ status: 409, json: { error: 'Device rejected edit' } });
      placed = body.blockId !== 0;
      return route.fulfill({ json: { ok: true } });
    });
    await page.route('**/api/preset/blocks/153/params', (route) => route.fulfill({ json: {
      block: 'Pitch 2', slug: 'pitch', page: -1, type: null, activeChannel: 'X', bypassed: false,
      named: [{ id: 1, name: 'Mix', value: 50, norm: 0.5, unit: '%' }], enums: [],
    } }));

    await bootCleanWorkbench(page);
    await page.locator('[data-idx="0,0"]').click();
    const search = page.getByPlaceholder(/Search amps/);
    await search.fill('Pitch 2');
    await page.getByText('Pitch 2', { exact: true }).first().click();
    await expect.poll(() => writes).toEqual([{ row: 1, col: 1, blockId: 153 }]);
    await expect(page.locator('[data-idx="0,0"].block')).toBeVisible();

    await page.locator('[data-idx="0,0"].block').click({ position: { x: 6, y: 6 } });
    await expect(page.getByRole('status').filter({ hasText: 'Read only' })).toBeVisible();
    await expect(page.locator('[data-be-key="k1"]').first()).toHaveAttribute('aria-disabled', 'true');
    await page.locator('[data-be-more]').click();
    await page.locator('.be-mi-remove').click();
    await page.locator('[data-menu-confirm]').click();
    await expect.poll(() => writes).toEqual([{ row: 1, col: 1, blockId: 153 }, { row: 1, col: 1, blockId: 0 }]);
    await expect(page.locator('[data-idx="0,0"].block')).toHaveCount(0);

    rejectWrite = true;
    await page.locator('[data-idx="0,0"]').click();
    await search.fill('Pitch 2');
    await page.getByText('Pitch 2', { exact: true }).first().click();
    await expect(page.locator('.toast')).toContainText('Grid edit failed');
    await expect(page.locator('[data-idx="0,0"].block')).toHaveCount(0);
  });
});
