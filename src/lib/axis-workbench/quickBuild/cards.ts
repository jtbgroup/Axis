/**
 * Quick Build cards (M8b, pure): derive the roster/instance map from `GET /blocks` (already model-expanded),
 * order it with M8a's `quickBuildOrder`, and classify every card against the current grid.
 *
 * Card state:
 * - `present`: the card's block FAMILY already has a cell in the grid (any instance) — greyed, not
 *   draggable; clicking selects/focuses that cell.
 * - `available`: placeable and not on the grid.
 * - `unavailable`: not in `GET /blocks` for this model — never produced (the server omits it).
 */
import type { BlockSummary } from '../../types';
import { quickBuildOrder, type QuickBuildCard, type QuickBuildGroup, type QuickBuildRosterRow } from './order';

export type QuickBuildCardState = 'available' | 'present';

export interface QuickBuildCardView extends QuickBuildCard {
  state: QuickBuildCardState;
  /** Exact effect id of this instance from GET /blocks. */
  effectId: number;
  /** The family's base effect id (the first instance). */
  baseEid: number;
  /** The grid cell of that family when `state === 'present'`. */
  presentCell?: { row: number; col: number };
}

export interface QuickBuildGridCell {
  row: number;
  col: number;
  effectId: number;
}

export interface QuickBuildCatalog {
  roster: QuickBuildRosterRow[];
  instances: Record<string, number>;
  inputs: number;
  outputs: number;
}

const groupOf = (slug: string): QuickBuildGroup =>
  slug === 'input' ? 'in' : slug === 'output' ? 'out' : slug === 'send' || slug === 'return' ? 'loop' : 'block';

/**
 * The roster the order module needs, from the instance-expanded `/blocks` rows. The served `label`/`group`/
 * `sortKey` (the M8a editor join table) are used when present; an older server falls back to the roster name.
 */
export function quickBuildCatalog(blocks: readonly BlockSummary[]): QuickBuildCatalog {
  const bySlug = new Map<string, { name: string; page: number; count: number; group: QuickBuildGroup; sortKey?: string }>();
  for (const block of blocks) {
    const row = bySlug.get(block.slug);
    const served = block.label ?? block.name.replace(/ \d+$/, '');
    bySlug.set(block.slug, {
      name: row?.name ?? served,
      page: Math.min(row?.page ?? Number.POSITIVE_INFINITY, block.page),
      count: (row?.count ?? 0) + 1,
      group: row?.group ?? block.group ?? groupOf(block.slug),
      sortKey: row?.sortKey ?? block.sortKey
    });
  }
  const roster: QuickBuildRosterRow[] = [...bySlug.entries()].map(([slug, row]) => ({
    slug,
    name: row.name,
    page: row.page,
    label: row.name,
    group: row.group,
    ...(row.sortKey ? { sortKey: row.sortKey } : {})
  }));
  const instances = Object.fromEntries([...bySlug.entries()].map(([slug, row]) => [slug, row.count]));
  return { roster, instances, inputs: bySlug.get('input')?.count ?? 0, outputs: bySlug.get('output')?.count ?? 0 };
}

/** The ordered cards with their grid state (unavailable families never reach this list). */
export function quickBuildCards(blocks: readonly BlockSummary[], grid: readonly QuickBuildGridCell[]): QuickBuildCardView[] {
  const catalog = quickBuildCatalog(blocks);
  const cards = quickBuildOrder(catalog.roster, { inputs: catalog.inputs, outputs: catalog.outputs, instances: catalog.instances });
  // Per-INSTANCE presence: only the card whose own eid is on the grid is greyed (Amp 1 stays available
  // while Amp 2 is placed), so a multi-instance family can still add its free instances.
  const occupied = new Map<number, { row: number; col: number }>();
  for (const cell of grid) if (!occupied.has(cell.effectId)) occupied.set(cell.effectId, { row: cell.row, col: cell.col });
  const ids = new Map<string, BlockSummary[]>();
  for (const block of blocks) {
    const family = ids.get(block.slug) ?? [];
    family.push(block);
    ids.set(block.slug, family);
  }
  for (const family of ids.values()) family.sort((a, b) => (a.instance ?? a.page) - (b.instance ?? b.page));
  return cards.map((card) => {
    const effectId = ids.get(card.slug)![card.instance - 1]!.page;
    const presentCell = occupied.get(effectId);
    return {
      ...card,
      effectId,
      baseEid: card.page,
      state: presentCell ? 'present' : 'available',
      ...(presentCell ? { presentCell } : {})
    };
  });
}
