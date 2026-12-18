import { db } from '../client';
import {
  ingredients as ingredientsTable,
  products as productsTable,
  recipeItems as recipeItemsTable,
  closings as closingsTable,
  closingLines as closingLinesTable,
  closingSales as closingSalesTable,
} from '../schema';
import { round2 } from '../../lib';

const costDefaults = {
  packaging_cost: 8,
  target_food_cost_pct: 33,
  vat_pct: 12,
  yield_qty: 1,
};

const seedIngredients = [
  { name: 'Espresso Beans', unit: 'g', category: 'Coffee', pack_price: 1100, pack_size: 1000, waste_pct: 0, sort_order: 1 },
  { name: 'Decaf Beans', unit: 'g', category: 'Coffee', pack_price: 1300, pack_size: 1000, waste_pct: 0, sort_order: 2 },
  { name: 'Whole Milk', unit: 'ml', category: 'Dairy', pack_price: 100, pack_size: 1000, waste_pct: 0, sort_order: 3 },
  { name: 'Oat Milk', unit: 'ml', category: 'Dairy', pack_price: 180, pack_size: 1000, waste_pct: 2, sort_order: 4 },
  { name: 'Chocolate Sauce', unit: 'ml', category: 'Syrups & sauces', pack_price: 450, pack_size: 1000, waste_pct: 1, sort_order: 5 },
  { name: 'Vanilla Syrup', unit: 'ml', category: 'Syrups & sauces', pack_price: 520, pack_size: 750, waste_pct: 0, sort_order: 6 },
  { name: 'Caramel Syrup', unit: 'ml', category: 'Syrups & sauces', pack_price: 520, pack_size: 750, waste_pct: 0, sort_order: 7 },
  { name: 'Matcha Powder', unit: 'g', category: 'Tea', pack_price: 650, pack_size: 100, waste_pct: 0, sort_order: 8 },
];

// `daily` is the typical weekday count sold; the generator varies it per day.
const seedProducts = [
  { name: 'Cappuccino', category: 'Espresso', size_label: '8 oz', recipe: { 'Espresso Beans': 7, 'Whole Milk': 150 }, selling_price: 120, daily: 22 },
  { name: 'Cappuccino', category: 'Espresso', size_label: '12 oz', recipe: { 'Espresso Beans': 9, 'Whole Milk': 210 }, selling_price: 155, daily: 14 },
  { name: 'Flat White', category: 'Espresso', size_label: '6 oz', recipe: { 'Espresso Beans': 14, 'Whole Milk': 160 }, selling_price: 160, daily: 8 },
  { name: 'Caffè Latte', category: 'Espresso', size_label: '12 oz', recipe: { 'Espresso Beans': 9, 'Whole Milk': 240 }, selling_price: 170, daily: 16 },
  { name: 'Americano', category: 'Espresso', size_label: '8 oz', recipe: { 'Espresso Beans': 7 }, selling_price: 85, daily: 12 },
  { name: 'Decaf Americano', category: 'Espresso', size_label: '8 oz', recipe: { 'Decaf Beans': 7 }, selling_price: 90, daily: 2 },
  { name: 'Cortado', category: 'Espresso', size_label: '4 oz', recipe: { 'Espresso Beans': 14, 'Whole Milk': 90 }, selling_price: 130, daily: 5 },
  { name: 'Oat Cappuccino', category: 'Espresso', size_label: '8 oz', recipe: { 'Espresso Beans': 7, 'Oat Milk': 150 }, selling_price: 175, daily: 7 },
  { name: 'Mocha', category: 'Flavored', size_label: '12 oz', recipe: { 'Espresso Beans': 9, 'Whole Milk': 200, 'Chocolate Sauce': 30 }, selling_price: 185, daily: 9 },
  { name: 'Vanilla Latte', category: 'Flavored', size_label: '12 oz', recipe: { 'Espresso Beans': 9, 'Whole Milk': 220, 'Vanilla Syrup': 20 }, selling_price: 180, daily: 10 },
  { name: 'Caramel Macchiato', category: 'Flavored', size_label: '12 oz', recipe: { 'Espresso Beans': 9, 'Whole Milk': 220, 'Caramel Syrup': 20 }, selling_price: 185, daily: 11 },
  { name: 'Iced Oat Latte', category: 'Flavored', size_label: '16 oz', recipe: { 'Espresso Beans': 14, 'Oat Milk': 250 }, selling_price: 195, daily: 6 },
  { name: 'Matcha Latte', category: 'Non-coffee', size_label: '12 oz', recipe: { 'Matcha Powder': 4, 'Whole Milk': 240 }, selling_price: 175, daily: 6 },
  { name: 'Hot Chocolate', category: 'Non-coffee', size_label: '8 oz', recipe: { 'Chocolate Sauce': 35, 'Whole Milk': 200 }, selling_price: 140, daily: 4 },
];

const DEMO_DAYS = 14;
const staff = ['Maya', 'Jun', 'Carla'];
const dayNotes = [
  'Steady day, no issues.',
  'Busy lunch rush. Milk pitcher spilled once at noon.',
  'Delivery arrived on time.',
  'Two drinks remade after a wrong order.',
  'Quiet afternoon. Cleaned the grinder.',
  'Gave one free cappuccino to a regular.',
  'Training a new barista on latte art, a bit more milk used.',
];

/** Small deterministic random generator so the demo looks the same every time. */
function makeRandom(seedValue: number) {
  let state = seedValue;
  return () => {
    state = (state * 48271) % 2147483647; // MINSTD: products stay below 2^53, so exact
    return state / 2147483647;
  };
}

function isoDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

function daysAgo(n: number) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return d;
}

/**
 * Insert one closing whose closing stock is chosen so the resulting variance
 * matches `variances`, making the demo history physically coherent.
 */
async function seedClosing(
  date: Date,
  countedAt: string,
  openings: Record<string, { opening?: number; deliveries?: number } | number>,
  sales: { productName: string; sizeLabel: string; quantity: number }[],
  variances: Record<string, number>,
  notes: string,
  preparedBy = 'Maya',
) {
  const allIngredients = await db.select().from(ingredientsTable);
  const allProducts = await db.select().from(productsTable);

  const soldByProduct = new Map<number, number>();
  for (const s of sales) {
    const product = allProducts.find((p) => p.name === s.productName && p.size_label === s.sizeLabel);
    if (product) soldByProduct.set(product.id, (soldByProduct.get(product.id) || 0) + s.quantity);
  }
  const theoretical = new Map<number, number>(allIngredients.map((i) => [i.id, 0]));
  const allRecipeRows = await db.select().from(recipeItemsTable);
  for (const product of allProducts) {
    const qty = soldByProduct.get(product.id) || 0;
    if (!qty) continue;
    const portions = product.yield_qty > 0 ? product.yield_qty : 1;
    for (const line of allRecipeRows.filter((r) => r.product_id === product.id)) {
      theoretical.set(line.ingredient_id, (theoretical.get(line.ingredient_id) || 0) + (line.qty / portions) * qty);
    }
  }

  const lines = allIngredients.map((ingredient) => {
    const raw = openings[ingredient.name];
    const opening = typeof raw === 'number' ? raw : raw?.opening ?? 0;
    const deliveries = typeof raw === 'number' ? 0 : raw?.deliveries ?? 0;
    const theoreticalUsage = round2(theoretical.get(ingredient.id) || 0);
    const variance = variances[ingredient.name] ?? 0;
    const closing = round2(opening + deliveries - theoreticalUsage - variance);
    const actual_usage = round2(opening + deliveries - closing);
    return {
      closing_id: 0,
      ingredient_id: ingredient.id,
      ingredient_name: ingredient.name,
      unit: ingredient.unit,
      opening: round2(opening),
      deliveries: round2(deliveries),
      waste: 0,
      closing,
      actual_usage,
      theoretical_usage: theoreticalUsage,
      variance: round2(actual_usage - theoreticalUsage),
    };
  });

  const [closing] = await db.insert(closingsTable)
    .values({ date: isoDate(date), counted_at: countedAt, prepared_by: preparedBy, notes, created_at: isoDate(date) })
    .returning();
  const closingId = closing.id;

  await db.insert(closingLinesTable).values(lines.map((line) => ({ ...line, closing_id: closingId })));

  const saleRows = sales
    .filter((s) => s.quantity > 0)
    .map((s) => ({
      closing_id: closingId,
      product_id: allProducts.find((p) => p.name === s.productName && p.size_label === s.sizeLabel)?.id ?? null,
      product_name: s.productName,
      size_label: s.sizeLabel,
      quantity: s.quantity,
    }));
  if (saleRows.length) await db.insert(closingSalesTable).values(saleRows);

  return new Map(lines.map((line) => [line.ingredient_name, line.closing]));
}

export async function seedDemoData() {
  await db.insert(ingredientsTable).values(seedIngredients);

  for (const p of seedProducts) {
    const { recipe, daily: _daily, ...rest } = p;
    const [product] = await db.insert(productsTable)
      .values({
        ...rest,
        packaging_cost: costDefaults.packaging_cost,
        target_food_cost_pct: costDefaults.target_food_cost_pct,
        vat_pct: costDefaults.vat_pct,
        yield_qty: costDefaults.yield_qty,
        created_at: isoDate(new Date()),
      })
      .returning();
    const productId = product.id;
    const ingredientByName = new Map(
      (await db.select().from(ingredientsTable)).map((i) => [i.name, i]),
    );
    for (const [ingredientName, qty] of Object.entries(recipe)) {
      const ingredient = ingredientByName.get(ingredientName);
      if (ingredient) {
        await db.insert(recipeItemsTable).values({
          product_id: productId,
          ingredient_id: ingredient.id,
          qty,
        });
      }
    }
  }

  const random = makeRandom(20261217);
  const packSize = new Map(seedIngredients.map((i) => [i.name, i.pack_size]));
  let stock = new Map<string, number>([
    ['Espresso Beans', 4000], ['Decaf Beans', 500], ['Whole Milk', 30000], ['Oat Milk', 6000],
    ['Chocolate Sauce', 1500], ['Vanilla Syrup', 1500], ['Caramel Syrup', 1500], ['Matcha Powder', 300],
  ]);

  for (let n = DEMO_DAYS; n >= 1; n--) {
    const date = daysAgo(n);
    const weekend = date.getDay() === 0 || date.getDay() === 6;
    const daySales = seedProducts.map((p) =>
      Math.max(0, Math.round(p.daily * (weekend ? 1.35 : 1) * (0.75 + random() * 0.5))),
    );
    const eveningAt = `${20 + (n % 3)}:${['05', '30', '45'][n % 3]}`;
    // Every other day has a mid-afternoon shift count as well as the evening one.
    const shifts: [string, number][] = n % 2 === 0 ? [['14:00', 0.45], [eveningAt, 0.55]] : [[eveningAt, 1]];
    let soldSoFar = daySales.map(() => 0);

    for (const [shiftIdx, [countedAt, share]] of shifts.entries()) {
      const last = shiftIdx === shifts.length - 1;
      const sales = seedProducts.map((p, idx) => ({
        productName: p.name,
        sizeLabel: p.size_label,
        quantity: last ? daySales[idx] - soldSoFar[idx] : Math.round(daySales[idx] * share),
      }));
      soldSoFar = soldSoFar.map((q, idx) => q + sales[idx].quantity);

      const usage = new Map<string, number>();
      sales.forEach((sale, idx) => {
        for (const [name, qty] of Object.entries(seedProducts[idx].recipe)) {
          usage.set(name, (usage.get(name) || 0) + qty * sale.quantity);
        }
      });

      // Restock in whole packs whenever today's opening would not cover ~1.5 days.
      const openings: Record<string, { opening: number; deliveries: number }> = {};
      const variances: Record<string, number> = {};
      for (const [name, opening] of stock) {
        const used = usage.get(name) || 0;
        const pack = packSize.get(name) || 1;
        const deliveries = opening < used * 1.5 ? Math.ceil((used * 2.5 - opening) / pack) * pack : 0;
        openings[name] = { opening, deliveries };
        // Mostly small losses (positive = more used than the recipes explain), sometimes a small gain.
        variances[name] = Math.round(used * (random() * 0.04 - 0.01));
      }

      stock = await seedClosing(
        date,
        countedAt,
        openings,
        sales,
        variances,
        last ? dayNotes[n % dayNotes.length] : '',
        staff[(n + shiftIdx) % staff.length],
      );
    }
  }
}
