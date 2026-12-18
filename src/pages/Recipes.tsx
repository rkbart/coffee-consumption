import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import Modal from "../components/Modal";
import Pagination from "../components/Pagination";
import SearchField from "../components/SearchField";
import { useDebouncedValue } from "../hooks";
import { api, type ProductInput } from "../api";
import type { Ingredient, PackagingMaterial, Product, Unit } from "../types";
import {
  fmt,
  money,
  recipeCost,
  unitLabel,
  type RecipeCost,
} from "../lib";
import { IconChevronDown, IconClose, IconEdit, IconPlus, IconTrash } from "../components/Icons";

interface IngredientDraftLine {
  ingredient_id: number | "";
  qty: string;
}

interface PackagingDraftLine {
  packaging_id: number | "";
  qty: string;
}

const pct = (value: number) => fmt(value, value % 1 ? 1 : 0);

const PRODUCTS_PER_PAGE = 12;

type SortKey = "name" | "size" | "price" | "foodCost";
type Sort = { key: SortKey; dir: "asc" | "desc" } | null;

const SORT_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "Menu group" },
  { value: "name:asc", label: "Drink name, A to Z" },
  { value: "name:desc", label: "Drink name, Z to A" },
  { value: "size:asc", label: "Size, small to large" },
  { value: "size:desc", label: "Size, large to small" },
  { value: "price:asc", label: "Selling price, low to high" },
  { value: "price:desc", label: "Selling price, high to low" },
  { value: "foodCost:asc", label: "Food cost, low to high" },
  { value: "foodCost:desc", label: "Food cost, high to low" },
];

// "8 oz" before "12 oz": compare the numbers inside labels as numbers.
const compareText = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

const matchesQuery = (query: string, values: (string | number | null | undefined)[]) =>
  !query || values.some((value) => String(value ?? "").toLowerCase().includes(query));

export default function Recipes() {
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [packaging, setPackaging] = useState<PackagingMaterial[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 250);
  const [menuGroup, setMenuGroup] = useState("all");
  const [page, setPage] = useState(1);
  // Only one recipe is open at a time.
  const [openId, setOpenId] = useState<number | null>(null);
  const [sort, setSort] = useState<Sort>(null);

  const [editing, setEditing] = useState<Product | "new" | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Product | null>(null);
  const [toast, setToast] = useState("");

  const load = async () => {
    try {
      const [nextIngredients, nextPackaging, nextProducts] = await Promise.all([
        api.ingredients(),
        api.packaging(),
        api.products(),
      ]);
      setIngredients(nextIngredients);
      setPackaging(nextPackaging);
      setProducts(nextProducts);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load recipes");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 2600);
    return () => clearTimeout(timer);
  }, [toast]);

  const query = debouncedSearch.trim().toLowerCase();
  const menuGroups = useMemo(
    () => [...new Set(products.map((product) => product.category))].sort(),
    [products],
  );

  const filteredProducts = useMemo(
    () =>
      products.filter(
        (product) =>
          (menuGroup === "all" || product.category === menuGroup) &&
          matchesQuery(query, [
            product.name,
            product.category,
            product.size_label,
            ...product.recipe.map((line) => line.ingredient_name),
            ...product.packaging.flatMap((line) => {
              const set = packaging.find((item) => item.id === line.packaging_id);
              return [line.packaging_name, ...(set?.components.map((component) => component.name) ?? [])];
            }),
          ]),
      ),
    [products, packaging, query, menuGroup],
  );

  // Sorted before paging so every page follows the same order. With no sort chosen,
  // drinks stay grouped by menu group.
  const sortedProducts = useMemo(() => {
    const groupIndex = (product: Product) => menuGroups.indexOf(product.category);
    if (!sort) return [...filteredProducts].sort((a, b) => groupIndex(a) - groupIndex(b));
    const value = (product: Product): string | number | null => {
      if (sort.key === "name") return product.name;
      if (sort.key === "size") return product.size_label || null;
      if (sort.key === "price") return product.selling_price;
      return recipeCost(product, ingredients, packaging).actualFoodCostPct;
    };
    const keyed = filteredProducts.map((product) => ({ product, value: value(product) }));
    keyed.sort((a, b) => {
      // Drinks without a value (no price, no size) always go last.
      if (a.value === null || b.value === null) {
        if (a.value === b.value) return 0;
        return a.value === null ? 1 : -1;
      }
      const order =
        typeof a.value === "number" && typeof b.value === "number"
          ? a.value - b.value
          : compareText(String(a.value), String(b.value));
      return (
        (sort.dir === "asc" ? order : -order) ||
        compareText(a.product.name, b.product.name) ||
        compareText(a.product.size_label, b.product.size_label)
      );
    });
    return keyed.map((row) => row.product);
  }, [filteredProducts, sort, menuGroups, ingredients, packaging]);

  const toggleSort = (key: SortKey) =>
    setSort((current) => ({ key, dir: current?.key === key && current.dir === "asc" ? "desc" : "asc" }));

  useEffect(() => {
    setPage(1);
  }, [query, menuGroup, sort]);

  const pageCount = Math.max(1, Math.ceil(filteredProducts.length / PRODUCTS_PER_PAGE));
  const safePage = Math.min(page, pageCount);
  const pagedProducts = sortedProducts.slice(
    (safePage - 1) * PRODUCTS_PER_PAGE,
    safePage * PRODUCTS_PER_PAGE,
  );

  const removeProduct = async (product: Product) => {
    try {
      await api.deleteProduct(product.id);
      setPendingDelete(null);
      setToast(`${product.name} removed from the menu`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete beverage");
    }
  };

  const summary = query
    ? `${filteredProducts.length} result${filteredProducts.length === 1 ? "" : "s"} for “${debouncedSearch.trim()}”`
    : menuGroup === "all"
      ? `${products.length} beverages · ${menuGroups.length} menu groups`
      : `${filteredProducts.length} in ${menuGroup}`;

  return (
    <>
      <PageHeader
        eyebrow="The menu"
        title="Recipes"
        description="Cost each drink from the ingredients and bases in the costing library, then add the complete packaging set for its size."
        actions={
          <button
            className="bg-primary text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary-active active:bg-primary-active transition-colors focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-2"
            onClick={() => setEditing("new")}
          >
            <IconPlus size={17} className="mr-1.5" /> New beverage
          </button>
        }
      />

      {error && (
        <div className="bg-red-soft border border-red rounded-lg p-3 text-red text-sm">
          {error}
        </div>
      )}

      <div className="mb-4 flex min-w-0 flex-col gap-3 sm:grid sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center lg:flex lg:flex-row lg:items-start lg:justify-between lg:gap-4">
        <div className="flex-1 min-w-0">
          <SearchField
            value={search}
            onChange={setSearch}
            placeholder="Search drinks, menu groups, ingredients…"
            label="Search recipes"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm font-medium text-ink-soft">
            <span>Menu group</span>
            <select
              value={menuGroup}
              onChange={(event) => setMenuGroup(event.target.value)}
              className="bg-surface border border-line rounded-lg px-2 py-1.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-1"
            >
              <option value="all">All menu groups</option>
              {menuGroups.map((group) => (
                <option key={group} value={group}>
                  {group}
                </option>
              ))}
            </select>
          </label>
          {/* The table headers sort on wider screens; phones get this menu instead. */}
          <label className="flex items-center gap-2 text-sm font-medium text-ink-soft md:hidden">
            <span>Sort by</span>
            <select
              value={sort ? `${sort.key}:${sort.dir}` : ""}
              onChange={(event) => {
                const [key, dir] = event.target.value.split(":");
                setSort(key ? { key: key as SortKey, dir: dir as "asc" | "desc" } : null);
              }}
              className="bg-surface border border-line rounded-lg px-2 py-1.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-1"
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="min-w-0 text-sm leading-relaxed text-muted sm:col-span-2 lg:flex-1">
          {summary}
        </p>
      </div>

      <section className="space-y-4">
        {loading ? (
          <div className="h-48 bg-surface-2 border border-line rounded-lg animate-pulse" />
        ) : filteredProducts.length === 0 ? (
          <div className="text-center py-8">
            <h2 className="text-xl font-serif font-medium text-ink mb-2">
              {query || menuGroup !== "all" ? "No drinks match" : "No beverages yet"}
            </h2>
            <p className="text-sm text-muted mb-4">
              {query
                ? `Nothing on the menu matches “${debouncedSearch.trim()}”. Try a different word or clear the search.`
                : menuGroup !== "all"
                  ? `No beverages are in ${menuGroup} yet.`
                  : "Add your first drink with its ingredients and packaging."}
            </p>
            {query || menuGroup !== "all" ? (
              <button
                className="bg-surface border border-line rounded-lg px-4 py-2 text-sm font-medium text-ink-soft hover:bg-surface-2 hover:text-ink transition-colors focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-1"
                onClick={() => {
                  setSearch("");
                  setMenuGroup("all");
                }}
              >
                Clear filters
              </button>
            ) : (
              <button
                className="bg-primary text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary-active active:bg-primary-active transition-colors focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-2"
                onClick={() => setEditing("new")}
              >
                <IconPlus size={17} className="mr-1.5" /> Add a beverage
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="overflow-hidden rounded-lg border border-line bg-surface">
              <div
                className={`hidden items-center gap-x-4 border-b border-line bg-surface-2 px-5 py-1.5 text-sm font-medium text-ink-soft md:grid ${ROW_COLUMNS}`}
              >
                <SortHeader label="Drink" sortKey="name" sort={sort} onSort={toggleSort} />
                <SortHeader label="Size" sortKey="size" sort={sort} onSort={toggleSort} />
                <span>Menu group</span>
                <SortHeader label="Selling price" sortKey="price" sort={sort} onSort={toggleSort} alignRight />
                <SortHeader label="Food cost" sortKey="foodCost" sort={sort} onSort={toggleSort} alignRight />
                {sort ? (
                  <button
                    type="button"
                    className="flex h-9 w-full items-center justify-center rounded-md text-ink-soft hover:bg-surface hover:text-ink"
                    aria-label="Clear sorting and group by menu group"
                    title="Clear sorting"
                    onClick={() => setSort(null)}
                  >
                    <IconClose size={14} />
                  </button>
                ) : (
                  <span />
                )}
              </div>
              <ul className="m-0 list-none divide-y divide-line p-0">
                {pagedProducts.map((product) => (
                  <RecipeRow
                    key={product.id}
                    product={product}
                    tone={groupTone(product.category, menuGroups)}
                    open={openId === product.id}
                    onToggle={() => setOpenId((current) => (current === product.id ? null : product.id))}
                    ingredients={ingredients}
                    packagingMaterials={packaging}
                    onEdit={() => setEditing(product)}
                    onDelete={() => setPendingDelete(product)}
                  />
                ))}
              </ul>
            </div>
            <Pagination
              page={safePage}
              pageCount={pageCount}
              total={filteredProducts.length}
              pageSize={PRODUCTS_PER_PAGE}
              onPageChange={setPage}
              label="beverages"
            />
          </>
        )}
      </section>

      <BeverageModal
        editing={editing}
        ingredients={ingredients}
        packagingMaterials={packaging}
        onClose={() => setEditing(null)}
        onSaved={async (message) => {
          setEditing(null);
          setToast(message);
          await load();
        }}
      />

      <Modal
        open={Boolean(pendingDelete)}
        title="Remove beverage?"
        subtitle="Past closings keep their snapshot, so history is not affected."
        onClose={() => setPendingDelete(null)}
      >
        <p className="text-sm leading-relaxed">
          <strong className="text-ink">{pendingDelete?.name}</strong>{" "}
          {pendingDelete?.size_label ? `· ${pendingDelete.size_label}` : ""} will be
          removed from the menu and from future counts.
        </p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            className="bg-surface border border-line rounded-lg px-4 py-2 text-sm font-medium text-ink-soft hover:bg-surface-2 hover:text-ink transition-colors focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-1"
            onClick={() => setPendingDelete(null)}
          >
            Keep it
          </button>
          <button
            className="bg-red text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-red-dark transition-colors focus:outline-none focus:ring-2 focus:ring-red focus:ring-offset-2"
            onClick={() => pendingDelete && removeProduct(pendingDelete)}
          >
            Remove beverage
          </button>
        </div>
      </Modal>

      {toast && (
        <div className="mt-4 bg-accent-soft text-accent-dark rounded-lg px-3 py-2 text-sm font-medium">
          {toast}
        </div>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- recipe card */

// Matte tones for menu groups; class names are literal so Tailwind keeps them.
const groupTones = [
  { bar: "bg-accent", chip: "bg-accent-soft text-accent-dark" },
  { bar: "bg-sand", chip: "bg-sand-soft text-sand" },
  { bar: "bg-teal", chip: "bg-teal-soft text-teal" },
  { bar: "bg-plum", chip: "bg-plum-soft text-plum" },
  { bar: "bg-ochre", chip: "bg-ochre-soft text-ochre" },
  { bar: "bg-green", chip: "bg-green-soft text-green" },
];

/** Colored by position among all menu groups (sorted), so filtering never changes a group's color. */
function groupTone(category: string, allGroups: string[]) {
  return groupTones[Math.max(0, allGroups.indexOf(category)) % groupTones.length];
}

type GroupTone = (typeof groupTones)[number];

function SortHeader({
  label,
  sortKey,
  sort,
  onSort,
  alignRight,
}: {
  label: string;
  sortKey: SortKey;
  sort: Sort;
  onSort: (key: SortKey) => void;
  alignRight?: boolean;
}) {
  const active = sort?.key === sortKey ? sort.dir : null;
  return (
    <button
      type="button"
      className={`-mx-2 flex min-h-9 items-center gap-1 rounded-md px-2 hover:bg-surface hover:text-ink ${alignRight ? "justify-end" : ""} ${active ? "text-ink" : ""}`}
      aria-label={`Sort by ${label.toLowerCase()}${active === "asc" ? ", now ascending" : active === "desc" ? ", now descending" : ""}`}
      onClick={() => onSort(sortKey)}
    >
      {label}
      <IconChevronDown
        size={14}
        aria-hidden="true"
        className={`transition-transform ${active ? "" : "opacity-30"} ${active === "asc" ? "rotate-180" : ""}`}
      />
    </button>
  );
}

// Shared by the header row and every recipe row so the columns line up.
const ROW_COLUMNS = "md:grid-cols-[minmax(0,1fr)_6rem_9rem_8rem_6rem_1.25rem]";

const foodCostLabel = (value: number | null) => (value === null ? "—" : `${value.toFixed(1)}%`);

function RecipeRow({
  product,
  tone,
  open,
  onToggle,
  ingredients,
  packagingMaterials,
  onEdit,
  onDelete,
}: {
  product: Product;
  tone: GroupTone;
  open: boolean;
  onToggle: () => void;
  ingredients: Ingredient[];
  packagingMaterials: PackagingMaterial[];
  onEdit: () => void;
  onDelete: () => void;
}) {
  const cost = recipeCost(product, ingredients, packagingMaterials);
  const fc = cost.actualFoodCostPct;
  const bodyId = `recipe-${product.id}-details`;

  return (
    <li>
      <button
        type="button"
        className={`grid w-full grid-cols-[minmax(0,1fr)_auto_1.25rem] items-center gap-x-4 px-4 py-4 text-left transition-colors hover:bg-surface-2 sm:px-5 ${ROW_COLUMNS} ${open ? "bg-surface-2" : ""}`}
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
      >
        <span className="min-w-0">
          <span className="block font-medium text-ink">{product.name}</span>
          <span className="flex items-center gap-2 text-sm text-muted md:hidden">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-sm ${tone.bar}`} aria-hidden="true" />
            {[product.size_label, product.category].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className="hidden text-ink-soft md:block">{product.size_label || "—"}</span>
        <span className="hidden min-w-0 items-center gap-2 text-ink-soft md:flex">
          <span className={`h-2.5 w-2.5 shrink-0 rounded-sm ${tone.bar}`} aria-hidden="true" />
          <span className="truncate">{product.category}</span>
        </span>
        <span className="text-right [font-variant-numeric:tabular-nums]">
          <span className="block font-medium text-ink">
            {product.selling_price !== null ? money(product.selling_price) : "No price"}
          </span>
          <span className="block text-sm text-muted md:hidden">{foodCostLabel(fc)} food cost</span>
        </span>
        <span className="hidden text-right text-ink-soft [font-variant-numeric:tabular-nums] md:block">
          {foodCostLabel(fc)}
        </span>
        <IconChevronDown
          size={20}
          className={`text-ink-soft transition-transform duration-300 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
        />
      </button>

      {/* Animates height with grid rows 0fr -> 1fr; inert keeps closed rows out of the tab order. */}
      <div
        id={bodyId}
        className={`grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
        inert={!open}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="border-t border-line px-4 py-5 sm:px-5">
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <section>
                <h3 className="mb-2 text-sm font-medium text-ink-soft">Ingredients</h3>
                {cost.lines.length === 0 ? (
                  <p className="text-sm text-muted">No ingredients on this recipe yet.</p>
                ) : (
                  <ul className="m-0 list-none divide-y divide-line p-0">
                    {cost.lines.map((line) => {
                      return (
                        <li key={line.item.id} className="flex items-baseline justify-between gap-3 py-2">
                          <div className="min-w-0">
                            <p className="text-ink">
                              {line.item.ingredient_name}{" "}
                              <span className="text-ink-soft [font-variant-numeric:tabular-nums]">
                                {fmt(line.item.qty, line.item.qty % 1 ? 1 : 0)} {unitLabel(line.item.unit)}
                              </span>
                            </p>
                          </div>
                          <span className="shrink-0 font-medium text-ink [font-variant-numeric:tabular-nums]">
                            {line.missingCost ? "—" : money(line.lineCost)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section>
                <h3 className="mb-2 text-sm font-medium text-ink-soft">
                  Cost summary{cost.yieldQty !== 1 ? ` (per serving; batch makes ${fmt(cost.yieldQty, cost.yieldQty % 1 ? 1 : 0)})` : ""}
                </h3>
                <CostList cost={cost} />
              </section>
            </div>

            {cost.missingCosts.length > 0 && (
              <p className="mt-5 rounded-lg bg-red-soft p-3 text-sm text-red">
                Costing is incomplete for {cost.missingCosts.join(", ")}. Check the purchase
                prices behind {cost.missingCosts.length === 1 ? "it" : "them"}.
              </p>
            )}
            <div className="mt-5 flex flex-wrap gap-3 border-t border-line pt-4">
              <button
                type="button"
                className="rounded-lg border border-line-strong bg-surface px-4 py-2.5 font-medium text-ink hover:bg-surface-2"
                onClick={onEdit}
              >
                <IconEdit size={18} /> Edit recipe
              </button>
              <button
                type="button"
                className="rounded-lg border border-line bg-surface px-4 py-2.5 font-medium text-red hover:bg-red-soft"
                onClick={onDelete}
              >
                <IconTrash size={18} /> Delete
              </button>
            </div>
          </div>
        </div>
      </div>
    </li>
  );
}

/** Cost summary shared by the recipe row and the form's live preview. */
function CostList({ cost }: { cost: RecipeCost }) {
  const vat = cost.sellingPrice !== null && cost.netPrice !== null ? cost.sellingPrice - cost.netPrice : null;
  const row = (label: string, value: string, strong = false, tone = "") => (
    <div key={label} className={`flex items-baseline justify-between gap-3 py-2 ${tone}`}>
      <dt className={strong ? `font-medium ${tone || "text-ink"}` : tone || "text-muted"}>{label}</dt>
      <dd className={`m-0 shrink-0 [font-variant-numeric:tabular-nums] ${strong ? "font-medium" : ""} ${tone || "text-ink"}`}>{value}</dd>
    </div>
  );
  return (
    <dl className="m-0 divide-y divide-line rounded-lg bg-surface-2 px-3 text-sm">
      {row("Ingredients", money(cost.portionCost))}
      {row("Packaging", money(cost.packaging))}
      {row("Total cost", money(cost.standardCost), true)}
      {vat !== null && row(`${pct(cost.vatPct)}% VAT`, money(vat))}
      {row("Selling price", cost.sellingPrice !== null ? money(cost.sellingPrice) : "—", true, "text-red")}
      {cost.margin !== null && row("Margin", money(cost.margin), true, "text-green")}
    </dl>
  );
}

/* ------------------------------------------------------------- beverage form */

const labelCls = "mb-2 block text-sm font-medium text-ink-soft";
const fieldCls =
  "w-full min-w-0 bg-surface border border-line rounded-lg px-3 py-2.5 text-ink focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-1";
const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

function FormSection({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-line p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-base font-medium text-ink">{title}</h3>
        {hint && <p className="text-sm text-muted">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function BeverageModal({
  editing,
  ingredients,
  packagingMaterials,
  onClose,
  onSaved,
}: {
  editing: Product | "new" | null;
  ingredients: Ingredient[];
  packagingMaterials: PackagingMaterial[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const isNew = editing === "new";
  const product = editing && editing !== "new" ? editing : null;

  const [name, setName] = useState("");
  const [category, setCategory] = useState("Espresso");
  const [size, setSize] = useState("");
  const [lines, setLines] = useState<IngredientDraftLine[]>([]);
  const [packLines, setPackLines] = useState<PackagingDraftLine[]>([]);
  const [yieldQty, setYieldQty] = useState("1");
  const [vat, setVat] = useState("12");
  const [sellingPrice, setSellingPrice] = useState("");
  // What the person is typing into Food cost %; null shows the value worked out from the price.
  const [foodCostDraft, setFoodCostDraft] = useState<string | null>(null);
  const [priceMissing, setPriceMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!editing) return;
    setName(product?.name ?? "");
    setCategory(product?.category ?? "Espresso");
    setSize(product?.size_label ?? "");
    setLines(
      product
        ? product.recipe.map((line) => ({
            ingredient_id: line.ingredient_id,
            qty: String(line.qty),
          }))
        : [{ ingredient_id: ingredients[0]?.id ?? "", qty: "" }],
    );
    setPackLines(
      product
        ? product.packaging.map((line) => ({
            packaging_id: line.packaging_id,
            qty: String(line.qty),
          }))
        : [],
    );
    setYieldQty(String(product?.yield_qty ?? 1));
    setVat(String(product?.vat_pct ?? 12));
    setSellingPrice(
      product?.selling_price !== null && product?.selling_price !== undefined
        ? String(product.selling_price)
        : "",
    );
    setFoodCostDraft(null);
    setPriceMissing(false);
    setError("");
  }, [editing, ingredients, packagingMaterials, product]);

  const updateLine = (index: number, patch: Partial<IngredientDraftLine>) => {
    setLines((current) =>
      current.map((line, i) => (i === index ? { ...line, ...patch } : line)),
    );
  };

  const updatePackLine = (index: number, patch: Partial<PackagingDraftLine>) => {
    setPackLines((current) =>
      current.map((line, i) => (i === index ? { ...line, ...patch } : line)),
    );
  };

  const draftRecipe = lines
    .filter((line) => line.ingredient_id !== "")
    .map((line, index) => {
      const ingredient = ingredients.find((i) => i.id === Number(line.ingredient_id));
      return {
        id: index,
        product_id: product?.id ?? 0,
        ingredient_id: Number(line.ingredient_id),
        qty: Number(line.qty) || 0,
        ingredient_name: ingredient?.name ?? "Ingredient",
        unit: (ingredient?.unit ?? "g") as Unit,
      };
    });

  const draftPackaging = packLines
    .filter((line) => line.packaging_id !== "")
    .map((line, index) => {
      const material = packagingMaterials.find(
        (row) => row.id === Number(line.packaging_id),
      );
      return {
        id: index,
        product_id: product?.id ?? 0,
        packaging_id: Number(line.packaging_id),
        packaging_name: material?.name ?? "Packaging",
        unit: "pcs" as Unit,
        qty: Number(line.qty) || 0,
      };
    });

  const price = Number(sellingPrice) > 0 ? Number(sellingPrice) : null;
  const draftProduct: Product = {
    id: product?.id ?? 0,
    name: name || "New beverage",
    category,
    size_label: size,
    yield_qty: Number(yieldQty) || 1,
        target_food_cost_pct: product?.target_food_cost_pct ?? 33,
    vat_pct: Number(vat) || 0,
    selling_price: price,
    recipe: draftRecipe,
    packaging: draftPackaging,
  };
  const preview = recipeCost(draftProduct, ingredients, packagingMaterials);
  const derivedFoodCost = preview.actualFoodCostPct;
  const foodCostValue =
    foodCostDraft ?? (derivedFoodCost !== null ? String(round1(derivedFoodCost)) : "");

  const changeSellingPrice = (value: string) => {
    setSellingPrice(value);
    setFoodCostDraft(null);
    if (Number(value) > 0) setPriceMissing(false);
  };

  // Food cost % = cost per drink ÷ price before VAT, so a typed % sets the price.
  const changeFoodCost = (value: string) => {
    setFoodCostDraft(value);
    const percent = Number(value);
    if (percent > 0 && preview.standardCost > 0) {
      const next = (preview.standardCost / (percent / 100)) * (1 + preview.vatPct / 100);
      setSellingPrice(String(round2(next)));
      setPriceMissing(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError("Give the beverage a name.");
      return;
    }
    if (price === null) {
      setPriceMissing(true);
      setError("Enter a selling price.");
      return;
    }
    const recipe = draftRecipe
      .filter((line) => line.qty > 0)
      .map((line) => ({ ingredient_id: line.ingredient_id, qty: line.qty }));
    const packagingLines = draftPackaging
      .filter((line) => line.qty > 0)
      .map((line) => ({ packaging_id: line.packaging_id, qty: line.qty }));

    if (recipe.length === 0) {
      setError("Add at least one ingredient with a quantity.");
      return;
    }
    if (new Set(recipe.map((l) => l.ingredient_id)).size !== recipe.length) {
      setError("Each ingredient can only appear once.");
      return;
    }
    if (new Set(packagingLines.map((l) => l.packaging_id)).size !== packagingLines.length) {
      setError("Each packaging set can only appear once.");
      return;
    }
    if (!(Number(yieldQty) > 0)) {
      setError("Yield must be greater than zero.");
      return;
    }

    const body: ProductInput = {
      name: name.trim(),
      category,
      size_label: size.trim(),
      recipe,
      packaging: packagingLines,
      yield_qty: Number(yieldQty) || 1,
            // The column keeps its old name; it now stores the food cost the price gives.
      target_food_cost_pct:
        derivedFoodCost !== null ? round1(derivedFoodCost) : product?.target_food_cost_pct ?? 33,
      vat_pct: Number(vat) || 0,
      selling_price: price,
    };

    setSaving(true);
    setError("");
    try {
      if (product) await api.updateProduct(product.id, body);
      else await api.createProduct(body);
      onSaved(product ? `${body.name} updated` : `${body.name} added to the menu`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save beverage");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={Boolean(editing)}
      title={isNew ? "New beverage" : "Edit beverage"}
      subtitle="Recipe quantities make one batch; yield splits its cost across servings."
      onClose={onClose}
      wide
    >
      <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
        <FormSection title="Drink">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.5fr)]">
            <label className="block sm:col-span-2 lg:col-span-1">
              <span className={labelCls}>
                Beverage name <span className="text-red" aria-hidden="true">*</span>
              </span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Classic Milk Tea"
                required
                autoFocus
                className={fieldCls}
              />
            </label>
            <label className="block">
              <span className={labelCls}>Size</span>
              <input value={size} onChange={(e) => setSize(e.target.value)} placeholder="16 oz" className={fieldCls} />
            </label>
            <label className="block">
              <span className={labelCls}>Menu group</span>
              <input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Espresso"
                list="category-options"
                className={fieldCls}
              />
              <datalist id="category-options">
                <option value="Espresso" />
                <option value="Brewed" />
                <option value="Iced" />
                <option value="Milk Tea" />
                <option value="Tea" />
                <option value="Other" />
              </datalist>
            </label>
          </div>
        </FormSection>

        <FormSection title="Ingredients" hint="Quantities for one batch">
          {lines.length > 0 && (
            <div className="mb-2 hidden grid-cols-[minmax(0,1fr)_6rem_5.5rem_2.75rem] gap-3 text-sm text-muted sm:grid" aria-hidden="true">
              <span>Ingredient</span>
              <span>Amount</span>
              <span className="text-right">Cost</span>
              <span />
            </div>
          )}
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {lines.map((line, index) => {
              const ingredient = ingredients.find((i) => i.id === Number(line.ingredient_id));
              const costed = preview.lines.find(
                (l) => l.item.ingredient_id === Number(line.ingredient_id),
              );
              return (
                <li key={index} className="grid grid-cols-[minmax(0,1fr)_auto_2.75rem] items-center gap-3 sm:grid-cols-[minmax(0,1fr)_8rem_5.5rem_2.75rem]">
                  <select
                    aria-label="Ingredient"
                    value={line.ingredient_id}
                    onChange={(e) =>
                      updateLine(index, {
                        ingredient_id: e.target.value === "" ? "" : Number(e.target.value),
                      })
                    }
                    className={`${fieldCls} col-span-3 sm:col-span-1`}
                  >
                    <option value="">Choose ingredient…</option>
                    {ingredients.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name}
                        {i.category.toLowerCase() === "base" ? " · base" : ""}
                      </option>
                    ))}
                  </select>
                  <span className="flex items-center gap-2">
                    <input
                      type="number"
                      min="0"
                      step="any"
                      aria-label="Amount"
                      value={line.qty}
                      onChange={(e) => updateLine(index, { qty: e.target.value })}
                      placeholder="0"
                      className={`${fieldCls} w-20 text-right sm:w-full`}
                    />
                    <span className="w-7 shrink-0 whitespace-nowrap text-sm text-muted">{ingredient ? unitLabel(ingredient.unit) : ""}</span>
                  </span>
                  <span className="text-right text-sm text-ink-soft [font-variant-numeric:tabular-nums]">
                    {costed && !costed.missingCost ? money(costed.lineCost) : "—"}
                  </span>
                  <button
                    type="button"
                    className="flex h-11 w-11 items-center justify-center rounded-lg text-muted hover:bg-red-soft hover:text-red focus:outline-none focus:ring-2 focus:ring-red focus:ring-offset-1"
                    aria-label="Remove ingredient"
                    onClick={() => setLines((current) => current.filter((_, i) => i !== index))}
                  >
                    <IconTrash size={16} />
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3">
            <button
              type="button"
              className="rounded-lg border border-line-strong bg-surface px-4 py-2.5 font-medium text-ink hover:bg-surface-2"
              onClick={() =>
                setLines((current) => [
                  ...current,
                  { ingredient_id: ingredients[0]?.id ?? "", qty: "" },
                ])
              }
            >
              <IconPlus size={16} /> Add ingredient
            </button>
            <Link className="text-sm text-accent" to="/library">
              Add a base or ingredient in the library
            </Link>
          </div>
        </FormSection>

        <FormSection title="Packaging" hint="Cost of each set comes from its components">
          {packLines.length > 0 && (
            <ul className="m-0 mb-4 flex list-none flex-col gap-3 p-0">
              {packLines.map((line, index) => {
                const costed = preview.packagingLines.find(
                  (row) => row.line.packaging_id === Number(line.packaging_id),
                );
                return (
                  <li key={index} className="grid grid-cols-[minmax(0,1fr)_auto_2.75rem] items-center gap-3 sm:grid-cols-[minmax(0,1fr)_8rem_5.5rem_2.75rem]">
                    <select
                      aria-label="Packaging set"
                      value={line.packaging_id}
                      onChange={(e) =>
                        updatePackLine(index, {
                          packaging_id: e.target.value === "" ? "" : Number(e.target.value),
                        })
                      }
                      className={`${fieldCls} col-span-3 sm:col-span-1`}
                    >
                      <option value="">Choose a packaging set…</option>
                      {packagingMaterials.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.name} · {row.components.length} component{row.components.length === 1 ? "" : "s"}
                        </option>
                      ))}
                    </select>
                    <span className="flex items-center gap-2">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        aria-label="Number of sets"
                        value={line.qty}
                        onChange={(e) => updatePackLine(index, { qty: e.target.value })}
                        placeholder="0"
                        className={`${fieldCls} w-20 text-right sm:w-full`}
                      />
                      <span className="w-7 shrink-0 whitespace-nowrap text-sm text-muted">set</span>
                    </span>
                    <span className="text-right text-sm text-ink-soft [font-variant-numeric:tabular-nums]">
                      {costed && !costed.missingCost ? money(costed.lineCost) : "—"}
                    </span>
                    <button
                      type="button"
                      className="flex h-11 w-11 items-center justify-center rounded-lg text-muted hover:bg-red-soft hover:text-red focus:outline-none focus:ring-2 focus:ring-red focus:ring-offset-1"
                      aria-label="Remove packaging"
                      onClick={() => setPackLines((current) => current.filter((_, i) => i !== index))}
                    >
                      <IconTrash size={16} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {packagingMaterials.length === 0 ? (
            <p className="text-sm text-muted">
              No packaging sets yet. Add a size set in the{" "}
              <Link className="text-accent" to="/library">
                costing library
              </Link>
              .
            </p>
          ) : (
            <button
              type="button"
              className="rounded-lg border border-line-strong bg-surface px-4 py-2.5 font-medium text-ink hover:bg-surface-2"
              onClick={() =>
                setPackLines((current) => [
                  ...current,
                  { packaging_id: packagingMaterials[0]?.id ?? "", qty: "1" },
                ])
              }
            >
              <IconPlus size={16} /> Add packaging set
            </button>
          )}
        </FormSection>

        <FormSection title="Price" hint="Change either the price or the food cost; the other updates">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div className="grid grid-cols-2 content-start gap-4">
              <label className="col-span-2 block sm:col-span-1">
                <span className={labelCls}>
                  Selling price <span className="text-red" aria-hidden="true">*</span>
                </span>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  inputMode="decimal"
                  required
                  value={sellingPrice}
                  onChange={(e) => changeSellingPrice(e.target.value)}
                  aria-invalid={priceMissing}
                  aria-describedby="selling-price-help"
                  className={`${fieldCls} ${priceMissing ? "border-red" : ""}`}
                />
                <span id="selling-price-help" className={`mt-1.5 block text-sm ${priceMissing ? "text-red" : "text-muted"}`}>
                  {priceMissing ? "Enter a selling price." : "Including VAT"}
                </span>
              </label>
              <label className="col-span-2 block sm:col-span-1">
                <span className={labelCls}>Food cost %</span>
                <input
                  type="number"
                  min="0.1"
                  max="100"
                  step="0.1"
                  inputMode="decimal"
                  value={foodCostValue}
                  onChange={(e) => changeFoodCost(e.target.value)}
                  onBlur={() => setFoodCostDraft(null)}
                  disabled={preview.standardCost <= 0}
                  aria-describedby="food-cost-help"
                  className={`${fieldCls} disabled:bg-surface-2 disabled:text-muted`}
                />
                <span id="food-cost-help" className="mt-1.5 block text-sm text-muted">
                  {preview.standardCost > 0 ? "Total cost ÷ price before VAT" : "Add ingredient costs first"}
                </span>
              </label>
              <label className="block">
                <span className={labelCls}>VAT %</span>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={vat}
                  onChange={(e) => {
                    setVat(e.target.value);
                    setFoodCostDraft(null);
                  }}
                  className={fieldCls}
                />
              </label>
              <label className="block">
                <span className={labelCls}>Servings per batch</span>
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  value={yieldQty}
                  onChange={(e) => setYieldQty(e.target.value)}
                  className={fieldCls}
                />
              </label>
            </div>
            <div>
              <p className={labelCls}>Cost summary</p>
              <CostList cost={preview} />
              {preview.missingCosts.length > 0 && (
                <p className="mt-3 text-sm text-red">
                  Costing is incomplete for {preview.missingCosts.join(", ")}.
                </p>
              )}
            </div>
          </div>
        </FormSection>

        {error && (
          <p className="rounded-lg bg-red-soft px-4 py-3 text-sm text-red" role="alert">
            {error}
          </p>
        )}

        <div className="flex flex-wrap justify-end gap-3 border-t border-line pt-5">
          <button
            type="button"
            className="min-h-11 rounded-lg border border-line-strong bg-surface px-5 py-2.5 font-medium text-ink hover:bg-surface-2"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="min-h-11 rounded-lg bg-primary px-5 py-2.5 font-medium text-white hover:bg-primary-active active:bg-primary-active disabled:opacity-50"
            disabled={saving}
          >
            {saving ? "Saving…" : isNew ? "Add beverage" : "Save changes"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
