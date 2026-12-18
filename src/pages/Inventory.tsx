import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import CountsList from "../components/CountsList";
import Pagination from "../components/Pagination";
import SearchField from "../components/SearchField";
import { useDebouncedValue } from "../hooks";
import { api } from "../api";
import type { DaySavedCount, Ingredient, Product } from "../types";
import {
  fmt,
  formatDate,
  fmtStockVariance,
  formatTime,
  isTime,
  liveLines,
  type LiveLine,
  nowTime,
  shiftDate,
  todayISO,
  unitLabel,
  varianceStatus,
} from "../lib";
import { IconArrowLeft, IconArrowRight, IconCheck, IconSpark } from "../components/Icons";

type CountDraft = {
  opening: string;
  deliveries: string;
  waste: string;
  closing: string;
};

const emptyDraft = (): CountDraft => ({
  opening: "",
  deliveries: "",
  waste: "",
  closing: "",
});

const isISODate = (value: string | null): value is string =>
  Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));

const DRINKS_PER_PAGE = 12;

const COUNT_FIELDS = [
  { key: "opening", label: "Opening" },
  { key: "deliveries", label: "Delivered" },
  { key: "waste", label: "Waste" },
  { key: "closing", label: "Closing" },
] as const;

const ITEMS_PER_PAGE = 10;

// Shared by the count sheet header and rows. Narrow screens scroll the sheet sideways.
const SHEET_COLUMNS = "grid grid-cols-[minmax(9rem,1fr)_repeat(4,5rem)_repeat(3,7.5rem)] items-center gap-3";

/** Shortage (more used than the drinks sold explain) is negative and red; overage is positive and green. */
function VarianceValue({ line, unit, counted }: { line: LiveLine; unit: string; counted: boolean }) {
  if (!counted) return <span className="text-muted" title="Enter the closing count">—</span>;
  const status = varianceStatus(line);
  const tone = status === "over" ? "text-red" : status === "under" ? "text-green" : "text-muted";
  return (
    <span className={`font-semibold ${tone}`}>
      {fmtStockVariance(line.variance)} {unit}
    </span>
  );
}

function BalanceBadge({ short, over, counted }: { short: number; over: number; counted: number }) {
  if (!counted) {
    return <span className="rounded-full bg-surface-2 px-3 py-1 text-sm font-medium text-ink-soft">Not counted yet</span>;
  }
  if (!short && !over) {
    return <span className="rounded-full bg-green-soft px-3 py-1 text-sm font-medium text-green">In balance</span>;
  }
  const parts = [short && `${short} short`, over && `${over} over`].filter(Boolean);
  return <span className="rounded-full bg-red-soft px-3 py-1 text-sm font-medium text-red">{parts.join(", ")}</span>;
}

const matchesQuery = (query: string, values: (string | number | null | undefined)[]) =>
  !query || values.some((value) => String(value ?? "").toLowerCase().includes(query));

export default function Inventory() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [date, setDate] = useState(() =>
    isISODate(searchParams.get("date")) ? (searchParams.get("date") as string) : todayISO(),
  );
  // The saved count being changed; "new" for a blank count; null opens the day's latest count.
  const [openId, setOpenId] = useState<number | "new" | null>(() =>
    searchParams.get("id") === "new" ? "new" : Number(searchParams.get("id")) || null,
  );
  const [countedAt, setCountedAt] = useState(nowTime);
  const [preparedBy, setPreparedBy] = useState("");
  const [nameMissing, setNameMissing] = useState(false);
  const preparedByRef = useRef<HTMLInputElement>(null);
  const [daySaved, setDaySaved] = useState<DaySavedCount[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [menuGroup, setMenuGroup] = useState("all");
  const [saleSearch, setSaleSearch] = useState("");
  const debouncedSaleSearch = useDebouncedValue(saleSearch, 250);
  const [salePage, setSalePage] = useState(1);
  const [sheetSearch, setSheetSearch] = useState("");
  const debouncedSheetSearch = useDebouncedValue(sheetSearch, 250);
  const [sheetPage, setSheetPage] = useState(1);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [drafts, setDrafts] = useState<Record<number, CountDraft>>({});
  const [salesDrafts, setSalesDrafts] = useState<Record<number, string>>({});
  const [notes, setNotes] = useState("");
  const [savedClosing, setSavedClosing] = useState<{ counted_at: string; prepared_by: string } | null>(null);
  const [carriedFrom, setCarriedFrom] = useState<string | null>(null);
  const [carriedTime, setCarriedTime] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [toast, setToast] = useState("");

  useEffect(() => {
    setSearchParams(openId ? { date, id: String(openId) } : { date }, { replace: true });
  }, [date, openId, setSearchParams]);

  const changeDate = (next: string) => {
    setDate(next);
    setOpenId(null);
  };

  const startNewCount = () => {
    setOpenId("new");
    setCountedAt(nowTime());
    setPreparedBy("");
    setNameMissing(false);
  };

  useEffect(() => {
    let ignore = false;
    setLoading(true);
    Promise.all([api.ingredients(), api.products(), api.day(date, { id: openId === "new" ? null : openId, countedAt })])
      .then(([nextIngredients, nextProducts, day]) => {
        if (ignore) return;
        // Coming back to a day opens its latest saved count, not a blank sheet.
        if (openId === null && day.saved.length) {
          ignore = true; // keep the loading state until that count arrives
          setOpenId(day.saved[0].id);
          return;
        }
        setIngredients(nextIngredients);
        setProducts(nextProducts);

        const nextCounts: Record<number, CountDraft> = {};
        for (const ingredient of nextIngredients) {
          const saved = day.counts.find((c) => c.ingredient_id === ingredient.id);
          nextCounts[ingredient.id] = saved
            ? {
                opening: String(saved.opening || ""),
                deliveries: String(saved.deliveries || ""),
                waste: String(saved.waste || ""),
                // In a saved count, closing 0 means it ran out; in a carried-over sheet it is just empty.
                closing: day.closing ? String(saved.closing ?? 0) : String(saved.closing || ""),
              }
            : emptyDraft();
        }
        const nextSales: Record<number, string> = {};
        for (const product of nextProducts) {
          const saved = day.sales.find((s) => s.product_id === product.id);
          nextSales[product.id] = String(saved?.quantity || "");
        }

        setDrafts(nextCounts);
        setSalesDrafts(nextSales);
        setNotes(day.closing?.notes ?? "");
        if (day.closing) {
          setPreparedBy(day.closing.prepared_by);
          setCountedAt(day.closing.counted_at);
          setSavedClosing({ counted_at: day.closing.counted_at, prepared_by: day.closing.prepared_by });
        } else {
          // An id from an old link that no longer exists falls back to a new count.
          if (typeof openId === "number") setOpenId("new");
          setSavedClosing(null);
        }
        setCarriedFrom(day.carried_from);
        setCarriedTime(day.carried_from_time);
        setDaySaved(day.saved);
        setError("");
      })
      .catch((err) => {
        if (!ignore) setError(err instanceof Error ? err.message : "Could not load the day");
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
    // countedAt only picks the carry-over when a sheet loads; typing a time must not reload it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, openId, reloadKey]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3000);
    return () => clearTimeout(timer);
  }, [toast]);

  const counts = useMemo(
    () =>
      ingredients.map((ingredient) => {
        const draft = drafts[ingredient.id] || emptyDraft();
        return {
          ingredient_id: ingredient.id,
          opening: Number(draft.opening) || 0,
          deliveries: Number(draft.deliveries) || 0,
          waste: Number(draft.waste) || 0,
          closing: Number(draft.closing) || 0,
        };
      }),
    [ingredients, drafts],
  );

  const sales = useMemo(
    () =>
      products.map((product) => ({
        product_id: product.id,
        quantity: Number(salesDrafts[product.id]) || 0,
      })),
    [products, salesDrafts],
  );

  const lines = useMemo(
    () => liveLines(ingredients, products, counts, sales),
    [ingredients, products, counts, sales],
  );

  const totalDrinks = sales.reduce((sum, sale) => sum + sale.quantity, 0);
  // Use and variance mean nothing until the closing count is in.
  const isCounted = (line: LiveLine) => (drafts[line.ingredient.id]?.closing ?? "") !== "";
  const statuses = lines.filter(isCounted).map(varianceStatus);
  const shortCount = statuses.filter((status) => status === "over").length;
  const overCount = statuses.filter((status) => status === "under").length;

  const setCount = (id: number, field: keyof CountDraft, value: string) => {
    setDrafts((current) => ({
      ...current,
      [id]: { ...(current[id] || emptyDraft()), [field]: value },
    }));
  };

  const setSale = (id: number, value: string) => {
    setSalesDrafts((current) => ({ ...current, [id]: value }));
  };

  const stepSale = (id: number, delta: number) => {
    setSalesDrafts((current) => {
      const next = Math.max(0, (Number(current[id]) || 0) + delta);
      return { ...current, [id]: next === 0 ? "" : String(next) };
    });
  };

  const save = async () => {
    if (!preparedBy.trim()) {
      setNameMissing(true);
      preparedByRef.current?.focus();
      return;
    }
    if (!isTime(countedAt)) {
      setSaveError("Enter the time of the count.");
      return;
    }
    setSaving(true);
    setSaveError("");
    try {
      const saved = await api.saveClosing({
        id: openId === "new" ? null : openId,
        date,
        counted_at: countedAt,
        prepared_by: preparedBy.trim(),
        notes,
        counts,
        sales,
      });
      setOpenId(saved.id);
      setReloadKey((n) => n + 1);
      setToast(`${formatTime(countedAt)} count saved for ${formatDate(date)}`);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Could not save the count");
    } finally {
      setSaving(false);
    }
  };

  const saleQuery = debouncedSaleSearch.trim().toLowerCase();
  const menuGroups = [...new Set(products.map((product) => product.category))].sort();
  const visibleProducts = useMemo(
    () =>
      products.filter(
        (product) =>
          (menuGroup === "all" || product.category === menuGroup) &&
          matchesQuery(saleQuery, [
            product.name,
            product.category,
            product.size_label,
            ...product.recipe.map((line) => line.ingredient_name),
          ]),
      ),
    [products, menuGroup, saleQuery],
  );

  useEffect(() => {
    setSalePage(1);
  }, [saleQuery, menuGroup]);

  const salePageCount = Math.max(1, Math.ceil(visibleProducts.length / DRINKS_PER_PAGE));
  const safeSalePage = Math.min(salePage, salePageCount);
  const pagedProducts = visibleProducts.slice(
    (safeSalePage - 1) * DRINKS_PER_PAGE,
    safeSalePage * DRINKS_PER_PAGE,
  );
  const sheetQuery = debouncedSheetSearch.trim().toLowerCase();
  const visibleLines = useMemo(
    () => lines.filter((line) => matchesQuery(sheetQuery, [line.ingredient.name, line.ingredient.category])),
    [lines, sheetQuery],
  );
  useEffect(() => {
    setSheetPage(1);
  }, [sheetQuery]);
  const sheetPageCount = Math.max(1, Math.ceil(visibleLines.length / ITEMS_PER_PAGE));
  const safeSheetPage = Math.min(sheetPage, sheetPageCount);
  const pagedLines = visibleLines.slice((safeSheetPage - 1) * ITEMS_PER_PAGE, safeSheetPage * ITEMS_PER_PAGE);

  return (
    <>
      <PageHeader
        eyebrow="Closing time"
        title="Daily count"
        description="Enter the drinks sold and count the shelf. The count sheet shows what the recipes say you should have used, and whether stock is short or over."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="p-1.5 hover:bg-surface-2 rounded-lg text-muted hover:text-accent transition-colors"
              aria-label="Previous day"
              onClick={() => changeDate(shiftDate(date, -1))}
            >
              <IconArrowLeft size={17} />
            </button>
            <label className="relative flex items-center gap-2">
              <input
                type="date"
                value={date}
                onChange={(e) => e.target.value && changeDate(e.target.value)}
                className="bg-surface border border-line rounded-lg px-3 py-2 text-ink focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-1"
              />
              <span className="hidden text-sm font-medium text-ink sm:inline">{formatDate(date)}</span>
            </label>
            <button
              type="button"
              className="p-1.5 hover:bg-surface-2 rounded-lg text-muted hover:text-accent transition-colors"
              aria-label="Next day"
              onClick={() => changeDate(shiftDate(date, 1))}
            >
              <IconArrowRight size={17} />
            </button>
          </div>
        }
      />
      <div className="flex flex-col gap-5">

      {error && (
        <div className="bg-red-soft border border-red rounded-lg px-4 py-3 flex items-center gap-3">
          {error}
        </div>
      )}
      {carriedFrom && !savedClosing && (
        <div className="bg-accent-soft border border-accent rounded-lg px-4 py-3 flex items-center gap-3">
          <IconSpark size={17} />
          <span>
            Opening stock carried over from the {formatDate(carriedFrom)}
            {carriedTime ? `, ${formatTime(carriedTime)}` : ""} count. Adjust it if the shelf
            count disagreed.
          </span>
        </div>
      )}
      {savedClosing && (
        <div className="bg-green-soft border border-green rounded-lg px-4 py-3 flex items-center gap-3">
          <IconCheck size={16} />
          <span>
            You are changing the {formatTime(savedClosing.counted_at)} count
            {savedClosing.prepared_by ? ` by ${savedClosing.prepared_by}` : ""}. Saving replaces it.
          </span>
        </div>
      )}

      {loading ? (
        <div className="bg-surface border border-line rounded-lg h-64 flex items-center justify-center" />
      ) : (
        <>
          <section className="rounded-lg border border-line bg-surface" aria-labelledby="drinks-sold-title">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4 sm:px-6">
              <div>
                <h2 id="drinks-sold-title" className="text-lg font-medium text-ink">Drinks sold</h2>
                <p className="mt-1 text-sm text-muted">Include comps, staff drinks and remakes.</p>
              </div>
              <span className="rounded-full bg-surface-2 px-3 py-1 text-sm font-medium text-ink">
                {fmt(totalDrinks)} {totalDrinks === 1 ? "cup" : "cups"}
              </span>
            </div>

            <div className="flex flex-wrap items-end gap-3 px-5 pt-4 sm:px-6">
              <SearchField
                value={saleSearch}
                onChange={setSaleSearch}
                placeholder="Search drinks…"
                label="Search drinks sold"
              />
              <select
                value={menuGroup}
                onChange={(event) => setMenuGroup(event.target.value)}
                aria-label="Menu group"
                className="min-h-11 bg-surface border border-line rounded-lg px-3 py-2 text-ink focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-1"
              >
                <option value="all">All menu groups</option>
                {menuGroups.map((group) => (
                  <option key={group} value={group}>
                    {group}
                  </option>
                ))}
              </select>
            </div>

            {visibleProducts.length === 0 ? (
              <div className="px-5 py-8 text-center">
                <p className="text-sm text-muted">
                  {saleQuery ? `No drinks match “${debouncedSaleSearch.trim()}”.` : `No drinks are in ${menuGroup} yet.`}
                </p>
                <button
                  type="button"
                  className="mt-3 min-h-11 rounded-lg border border-line px-4 py-2 text-sm font-medium text-ink hover:bg-surface-2"
                  onClick={() => {
                    setSaleSearch("");
                    setMenuGroup("all");
                  }}
                >
                  Clear filters
                </button>
              </div>
            ) : (
              <>
                <ul className="grid grid-cols-1 gap-x-6 px-5 pt-2 sm:px-6 md:grid-cols-2">
                  {pagedProducts.map((product) => (
                    <li key={product.id} className="flex items-center justify-between gap-3 border-b border-line/60 py-2">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{product.name}</p>
                        <p className="text-sm text-muted">{product.size_label || product.category}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => stepSale(product.id, -1)}
                          aria-label={`One less ${product.name}`}
                          className="flex h-11 w-11 items-center justify-center rounded-lg border border-line text-lg text-ink hover:bg-surface-2"
                        >
                          −
                        </button>
                        <input
                          type="number"
                          min="0"
                          inputMode="numeric"
                          className="h-11 w-14 rounded-lg border border-line bg-surface text-center text-ink focus:outline-none focus:ring-2 focus:ring-accent"
                          placeholder="0"
                          value={salesDrafts[product.id] ?? ""}
                          onChange={(e) => setSale(product.id, e.target.value)}
                          aria-label={`${product.name} sold`}
                        />
                        <button
                          type="button"
                          onClick={() => stepSale(product.id, 1)}
                          aria-label={`One more ${product.name}`}
                          className="flex h-11 w-11 items-center justify-center rounded-lg border border-line text-lg text-ink hover:bg-surface-2"
                        >
                          +
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
                <div className="px-5 pb-2 sm:px-6">
                  <Pagination
                    page={safeSalePage}
                    pageCount={salePageCount}
                    total={visibleProducts.length}
                    pageSize={DRINKS_PER_PAGE}
                    onPageChange={setSalePage}
                    label="drinks"
                  />
                </div>
              </>
            )}
          </section>

          <section className="rounded-lg border border-line bg-surface" aria-labelledby="count-sheet-title">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4 sm:px-6">
              <div>
                <h2 id="count-sheet-title" className="text-lg font-medium text-ink">Count sheet</h2>
                <p className="mt-1 text-sm text-muted">Grams for solids, ml for liquids.</p>
              </div>
              <BalanceBadge short={shortCount} over={overCount} counted={statuses.length} />
            </div>

            <div className="px-5 pt-4 sm:px-6">
              <SearchField
                value={sheetSearch}
                onChange={setSheetSearch}
                placeholder="Search ingredients…"
                label="Search count sheet"
              />
            </div>

            {visibleLines.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-muted">No ingredients match “{debouncedSheetSearch.trim()}”.</p>
            ) : (
              <>
                <div className="mt-3 overflow-x-auto">
                  <div className="min-w-[58rem]">
                    <div className={`${SHEET_COLUMNS} border-b border-line px-5 py-3 whitespace-nowrap text-sm font-medium text-ink-soft sm:px-6`}>
                      {/* Name stays in view while the sheet scrolls sideways on small screens. */}
                      <span className="sticky left-0 z-10 -ml-5 bg-surface pl-5 sm:-ml-6 sm:pl-6">Ingredient</span>
                      {COUNT_FIELDS.map((field) => (
                        <span key={field.key} className="text-right">{field.label}</span>
                      ))}
                      <span className="text-right">Actual use</span>
                      <span className="text-right">Theoretical use</span>
                      <span className="text-right">Variance</span>
                    </div>
                    <ul>
                      {pagedLines.map((line) => {
                        const unit = unitLabel(line.ingredient.unit);
                        const counted = isCounted(line);
                        return (
                          <li key={line.ingredient.id} className={`${SHEET_COLUMNS} border-b border-line/60 px-5 py-2 sm:px-6`}>
                            <p className="sticky left-0 z-10 -my-2 -ml-5 min-w-0 self-stretch bg-surface py-2 pl-5 font-medium text-ink flex items-center sm:-ml-6 sm:pl-6">
                              <span>
                                {line.ingredient.name} <span className="text-sm font-normal text-muted">{unit}</span>
                              </span>
                            </p>
                            {COUNT_FIELDS.map((field) => (
                              <input
                                key={field.key}
                                className="h-11 w-full min-w-0 rounded-lg border border-line bg-surface px-2 text-right text-ink focus:outline-none focus:ring-2 focus:ring-accent"
                                type="number"
                                min="0"
                                step="any"
                                inputMode="decimal"
                                placeholder="0"
                                value={drafts[line.ingredient.id]?.[field.key] ?? ""}
                                onChange={(e) => setCount(line.ingredient.id, field.key, e.target.value)}
                                aria-label={`${line.ingredient.name} ${field.label.toLowerCase()}`}
                              />
                            ))}
                            <span className="text-right font-medium text-ink">{counted ? `${fmt(line.actual)} ${unit}` : "—"}</span>
                            <span className="text-right font-medium text-ink">{fmt(line.theoretical)} {unit}</span>
                            <span className="text-right">
                              <VarianceValue line={line} unit={unit} counted={counted} />
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                </div>
                <div className="px-5 sm:px-6">
                  <Pagination
                    page={safeSheetPage}
                    pageCount={sheetPageCount}
                    total={visibleLines.length}
                    pageSize={ITEMS_PER_PAGE}
                    onPageChange={setSheetPage}
                    label="ingredients"
                  />
                </div>
              </>
            )}

            <p className="px-5 py-4 text-sm text-muted sm:px-6">
              Actual use = opening + delivered − waste − closing. Theoretical use = drinks sold × recipe.
              Variance = theoretical − actual use: a minus (red) means stock is short, a plus (green) means stock is over.
            </p>
          </section>
        </>
      )}

      {!loading && (
        <section className="rounded-lg border border-line bg-surface p-5 sm:p-6" aria-labelledby="sign-off-title">
          <h2 id="sign-off-title" className="text-lg font-medium text-ink">Sign off this count</h2>
          <p className="mt-1 text-sm text-muted">Check the numbers above, then add when you counted and who counted.</p>

          <div className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-ink-soft">Counted at</span>
              <input
                type="time"
                required
                value={countedAt}
                onChange={(e) => setCountedAt(e.target.value)}
                className="w-full bg-surface border border-line rounded-lg px-4 py-3 text-ink focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-1"
              />
            </label>
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-ink-soft">
                Prepared by <span className="text-red" aria-hidden="true">*</span>
              </span>
              <input
                ref={preparedByRef}
                value={preparedBy}
                onChange={(event) => {
                  setPreparedBy(event.target.value);
                  if (event.target.value.trim()) setNameMissing(false);
                }}
                placeholder="Name or initials"
                maxLength={80}
                required
                aria-invalid={nameMissing}
                aria-describedby={nameMissing ? "prepared-by-error" : undefined}
                className={`w-full min-w-0 bg-surface border rounded-lg px-4 py-3 text-ink focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-1 ${
                  nameMissing ? "border-red" : "border-line"
                }`}
              />
              {nameMissing && (
                <span id="prepared-by-error" className="mt-2 block text-sm text-red">
                  Enter who prepared this count.
                </span>
              )}
            </label>
          </div>

          <label className="mt-5 block">
            <span className="mb-2 block text-sm font-medium text-ink-soft">Notes (optional)</span>
            <textarea
              rows={3}
              placeholder="Comps, spills, deliveries, anything that explains the gap…"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full bg-surface border border-line rounded-lg px-4 py-3 text-ink focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-1"
            />
          </label>

          <div className="mt-6 flex flex-wrap items-center gap-4">
            <button
              type="button"
              className="min-h-12 rounded-lg bg-primary px-6 py-3 font-medium text-white hover:bg-primary-active active:bg-primary-active transition-colors disabled:opacity-50"
              onClick={save}
              disabled={saving}
            >
              {saving ? "Saving…" : savedClosing ? "Update this count" : "Save count"}
            </button>
            <p className="text-sm text-muted">Saves a permanent snapshot of this count's variance.</p>
          </div>
          {saveError && (
            <p role="alert" className="mt-4 rounded-lg border border-red bg-red-soft px-4 py-3 text-ink">
              {saveError}
            </p>
          )}
        </section>
      )}

      {!loading && daySaved.length > 0 && (
        <section className="rounded-lg border border-line bg-surface p-5 sm:p-6" aria-labelledby="saved-counts-title">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 id="saved-counts-title" className="text-lg font-medium text-ink">Counts saved on {formatDate(date)}</h2>
            {openId !== "new" && (
              <button
                type="button"
                className="min-h-11 rounded-lg border border-line-strong bg-surface px-4 py-2 font-medium text-ink hover:bg-surface-2"
                onClick={startNewCount}
              >
                Start a new count
              </button>
            )}
          </div>
          <CountsList rows={daySaved} activeId={typeof openId === "number" ? openId : null} onSelect={(row) => setOpenId(row.id)} />
        </section>
      )}

      {toast && <div className="fixed bottom-4 right-4 z-50 bg-ink text-white px-4 py-2 rounded-lg shadow-lg">{toast}</div>}
      </div>
    </>
  );
}
