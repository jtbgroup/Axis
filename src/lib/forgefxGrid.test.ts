import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgefx } from './forgefx';

afterEach(() => vi.unstubAllGlobals());

describe('grid writes', () => {
  it.each([
    () => forgefx.placeCell(1, 2, 200),
    () => forgefx.clearCell(1, 2),
    () => forgefx.cable(1, 1, 1, true)
  ])('rejects an unconfirmed response', async (write) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: false }), {
      status: 200, headers: { 'content-type': 'application/json' }
    })));
    await expect(write()).rejects.toThrow('did not confirm');
  });
});
