import { db } from '../db/client';
import { and, eq } from 'drizzle-orm';
import {
  closings as closingsTable,
  closingLines as closingLinesTable,
  closingSales as closingSalesTable,
  ingredients as ingredientsTable,
} from '../db/schema';
import { productRepository } from './product-repository';
import { computeUsage, isFlagged, round2, shortOverCounts } from '../lib';
import type {
  ClosingDetail,
  ClosingSummary,
  CountEntry,
  Ingredient,
  SaleEntry,
} from '../types';

/** Newest first: by date, then by time of count ("HH:MM" sorts as text). */
const newestFirst = (a: { date: string; counted_at: string }, b: { date: string; counted_at: string }) =>
  b.date.localeCompare(a.date) || b.counted_at.localeCompare(a.counted_at);

export const closingRepository = {
  async closingsForDate(date: string) {
    const rows = await db.select().from(closingsTable).where(eq(closingsTable.date, date));
    return rows.sort((a, b) => a.counted_at.localeCompare(b.counted_at));
  },

  async getClosingDetail(id: number): Promise<ClosingDetail | null> {
    const closing = await db.select().from(closingsTable).where(eq(closingsTable.id, id));
    if (closing.length === 0) return null;
    const [lines, sales] = await Promise.all([
      db
        .select()
        .from(closingLinesTable)
        .where(eq(closingLinesTable.closing_id, id))
        .orderBy(closingLinesTable.id),
      db
        .select()
        .from(closingSalesTable)
        .where(eq(closingSalesTable.closing_id, id))
        .orderBy(closingSalesTable.id),
    ]);
    return {
      ...closing[0],
      lines: lines.map((line) => ({ ...line, unit: line.unit as import('../types').Unit })),
      sales,
    } as ClosingDetail;
  },

  /** The most recent count before this date and time: where opening stock carries over from. */
  async previousClosingFor(date: string, countedAt: string, excludeId?: number) {
    const rows = await db.select().from(closingsTable);
    const previous = rows
      .filter(
        (c) =>
          c.id !== excludeId &&
          (c.date < date || (c.date === date && c.counted_at < countedAt)),
      )
      .sort(newestFirst)[0];
    if (!previous) return null;
    const lines = await db
      .select()
      .from(closingLinesTable)
      .where(eq(closingLinesTable.closing_id, previous.id));
    return { date: previous.date, counted_at: previous.counted_at, lines };
  },

  async listClosings(): Promise<ClosingSummary[]> {
    const [closings, lines] = await Promise.all([
      db.select().from(closingsTable),
      db.select().from(closingLinesTable),
    ]);
    const linesByClosing = new Map<number, typeof lines>();
    for (const line of lines) {
      if (!linesByClosing.has(line.closing_id)) linesByClosing.set(line.closing_id, []);
      linesByClosing.get(line.closing_id)!.push(line);
    }
    return closings
      .map((c) => {
        const closingLines = linesByClosing.get(c.id) || [];
        return {
          id: c.id,
          date: c.date,
          counted_at: c.counted_at,
          prepared_by: c.prepared_by,
          notes: c.notes,
          created_at: c.created_at,
          ingredient_count: closingLines.length,
          flagged_count: closingLines.filter(isFlagged).length,
          ...shortOverCounts(closingLines),
        };
      })
      .sort(newestFirst);
  },

  /**
   * Saves a count. With `id`, updates that count in place (its id, and so history links,
   * stay the same). Refuses a time another count on the same date already uses, so one
   * person's count is never silently replaced by another's.
   */
  async saveClosing({
    id,
    date,
    counted_at,
    prepared_by,
    notes = '',
    counts = [],
    sales = [],
  }: {
    id?: number | null;
    date: string;
    counted_at: string;
    prepared_by: string;
    notes?: string;
    counts: CountEntry[];
    sales: SaleEntry[];
  }): Promise<ClosingDetail | null> {
    if (!prepared_by.trim()) throw new Error('Enter who prepared this count before saving.');

    const clash = await db
      .select()
      .from(closingsTable)
      .where(and(eq(closingsTable.date, date), eq(closingsTable.counted_at, counted_at)));
    if (clash.some((c) => c.id !== id)) {
      throw new Error(
        'Another count is already saved at this time on this day. Open it from the saved counts list at the bottom to change it, or pick a different time.',
      );
    }

    const [ingredients, products] = await Promise.all([
      db.select().from(ingredientsTable),
      productRepository.getAll(),
    ]);

    const lines = computeUsage({
      ingredients: ingredients as unknown as Ingredient[],
      products,
      sales,
      counts,
    });

    let closingId: number;
    let previousClosing = new Map<number | null, number>();
    if (id) {
      const updated = await db
        .update(closingsTable)
        .set({ date, counted_at, prepared_by: prepared_by.trim(), notes })
        .where(eq(closingsTable.id, id))
        .returning();
      if (updated.length === 0) throw new Error('This count no longer exists. Reload the page and try again.');
      closingId = id;
      previousClosing = new Map(
        (await db.select().from(closingLinesTable).where(eq(closingLinesTable.closing_id, id))).map((l) => [
          l.ingredient_id,
          l.closing,
        ]),
      );
      await db.delete(closingLinesTable).where(eq(closingLinesTable.closing_id, id));
      await db.delete(closingSalesTable).where(eq(closingSalesTable.closing_id, id));
    } else {
      const [closing] = await db
        .insert(closingsTable)
        .values({
          date,
          counted_at,
          prepared_by: prepared_by.trim(),
          notes,
          created_at: new Date().toISOString().slice(0, 10),
        })
        .returning();
      closingId = closing.id;
    }

    if (lines.length) {
      await db.insert(closingLinesTable).values(
        lines.map((line) => ({
          closing_id: closingId,
          ingredient_id: line.ingredient_id,
          ingredient_name: line.name,
          unit: line.unit,
          opening: line.opening,
          deliveries: line.deliveries,
          waste: line.waste,
          closing: line.closing,
          actual_usage: line.actual_usage,
          theoretical_usage: line.theoretical_usage,
          variance: line.variance,
        })),
      );
    }

    const salesById = new Map(sales.map((s) => [Number(s.product_id), Number(s.quantity) || 0]));
    for (const product of products) {
      const quantity = salesById.get(product.id) || 0;
      if (quantity > 0) {
        await db.insert(closingSalesTable).values({
          closing_id: closingId,
          product_id: product.id,
          product_name: product.name,
          size_label: product.size_label,
          quantity,
        });
      }
    }

    if (id) await this.carryForward(closingId, date, counted_at, previousClosing, lines);
    return this.getClosingDetail(closingId);
  },

  /**
   * After a count is edited, the next count's opening follows its new closing, so shift
   * counts on the same day stay linked. Only openings still equal to the old closing move:
   * an opening someone typed by hand is left alone.
   */
  async carryForward(
    id: number,
    date: string,
    countedAt: string,
    oldClosing: Map<number | null, number>,
    lines: { ingredient_id: number; closing: number }[],
  ) {
    const next = (await db.select().from(closingsTable))
      .filter((c) => c.id !== id && (c.date > date || (c.date === date && c.counted_at > countedAt)))
      .sort((a, b) => -newestFirst(a, b))[0];
    if (!next) return;
    const newClosing = new Map(lines.map((l) => [l.ingredient_id, l.closing]));
    const nextLines = await db.select().from(closingLinesTable).where(eq(closingLinesTable.closing_id, next.id));
    for (const line of nextLines) {
      const before = oldClosing.get(line.ingredient_id);
      const after = newClosing.get(line.ingredient_id);
      if (before === undefined || after === undefined || before === after || line.opening !== before) continue;
      const actual = round2(after + line.deliveries - line.waste - line.closing);
      await db
        .update(closingLinesTable)
        .set({ opening: after, actual_usage: actual, variance: round2(actual - line.theoretical_usage) })
        .where(eq(closingLinesTable.id, line.id));
    }
  },

  async deleteClosing(id: number) {
    await db.delete(closingsTable).where(eq(closingsTable.id, id));
  },
};