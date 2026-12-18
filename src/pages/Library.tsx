import { useEffect, useMemo, useState } from "react";
import PageHeader from "../components/PageHeader";
import Modal from "../components/Modal";
import Collapse from "../components/Collapse";
import Pagination from "../components/Pagination";
import SearchField from "../components/SearchField";
import {
  IngredientModal,
  PackagingModal,
} from "../components/LibraryModals";
import { useDebouncedValue } from "../hooks";
import { api } from "../api";
import type { Ingredient, PackagingMaterial, Product } from "../types";
import { fmt, money, unitLabel, unitMoney } from "../lib";
import { IconChevronDown, IconCoffee, IconMilk, IconPlus, IconEdit, IconTrash } from "../components/Icons";
import {
  ClearSort,
  SortHeader,
  SortSelect,
  compareText,
  groupTone,
  nextSort,
  sortRows,
  type GroupTone,
  type SortState,
} from "../components/SortableTable";

const PER_PAGE = 12;

const matchesQuery = (query: string, values: (string | number | null | undefined)[]) =>
  !query || values.some((value) => String(value ?? "").toLowerCase().includes(query));

// Shared by each table's header row and its rows so the columns line up.
const INGREDIENT_COLUMNS = "md:grid-cols-[minmax(0,1fr)_10.5rem_3rem_10rem_8rem_1.25rem]";

type IngredientSortKey = "name" | "category" | "price" | "unitCost";

const INGREDIENT_SORT_OPTIONS = [
  { value: "", label: "Category" },
  { value: "name:asc", label: "Name, A to Z" },
  { value: "name:desc", label: "Name, Z to A" },
  { value: "category:asc", label: "Category, A to Z" },
  { value: "category:desc", label: "Category, Z to A" },
  { value: "price:asc", label: "Pack price, low to high" },
  { value: "price:desc", label: "Pack price, high to low" },
  { value: "unitCost:asc", label: "Cost per unit, low to high" },
  { value: "unitCost:desc", label: "Cost per unit, high to low" },
];
const PACKAGING_COLUMNS = "md:grid-cols-[minmax(0,1fr)_8rem_9rem_1.25rem]";

const drinkName = (product: Product) =>
  product.size_label ? `${product.name} ${product.size_label}` : product.name;

const ingredientCosting = (ingredient: Ingredient) => {
  const usable = ingredient.pack_size * (1 - (ingredient.waste_pct || 0) / 100);
  return {
    usable,
    unitCost: ingredient.pack_price > 0 && usable > 0 ? ingredient.pack_price / usable : null,
  };
};

const packagingTotalCost = (material: PackagingMaterial) => {
  if (material.components.length === 0) return null;
  let total = 0;
  for (const component of material.components) {
    const net = component.pack_size * (1 - (component.waste_pct || 0) / 100);
    if (component.pack_price <= 0 || net <= 0) return null;
    total += (component.pack_price / net) * component.qty_needed;
  }
  return total;
};

export default function Library() {
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [packaging, setPackaging] = useState<PackagingMaterial[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 250);
  const [tab, setTab] = useState<"ingredients" | "packaging">("ingredients");
  const [page, setPage] = useState(1);
  const [category, setCategory] = useState("all");
  const [sort, setSort] = useState<SortState<IngredientSortKey>>(null);

  const [ingredientModal, setIngredientModal] = useState<Ingredient | "new" | null>(null);
  const [packagingModal, setPackagingModal] = useState<PackagingMaterial | "new" | null>(
    null,
  );
  const [products, setProducts] = useState<Product[]>([]);
  // One open row at a time across both tabs: "i-<id>" or "p-<id>".
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<
    { kind: "ingredient"; item: Ingredient } | { kind: "packaging"; item: PackagingMaterial } | null
  >(null);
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
      setError(err instanceof Error ? err.message : "Could not load the costing library");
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
  const categories = useMemo(
    () => [...new Set(ingredients.map((ingredient) => ingredient.category))].sort(),
    [ingredients],
  );

  // Filtered, then sorted before paging so every page follows the same order.
  // With no sort chosen, ingredients stay together by category.
  const filteredIngredients = useMemo(() => {
    const rows = ingredients.filter(
      (ingredient) =>
        (category === "all" || ingredient.category === category) &&
        matchesQuery(query, [ingredient.name, ingredient.category, ingredient.unit]),
    );
    const byName = (a: Ingredient, b: Ingredient) => compareText(a.name, b.name);
    if (!sort) return rows.sort((a, b) => compareText(a.category, b.category) || byName(a, b));
    return sortRows(
      rows,
      sort,
      (ingredient, key) => {
        if (key === "name") return ingredient.name;
        if (key === "category") return ingredient.category;
        if (key === "price") return ingredient.pack_price > 0 ? ingredient.pack_price : null;
        return ingredientCosting(ingredient).unitCost;
      },
      byName,
    );
  }, [ingredients, query, category, sort]);

  const filteredPackaging = useMemo(
    () =>
      packaging.filter((material) =>
        matchesQuery(query, [
          material.name,
          material.description,
          ...material.components.flatMap((component) => [component.name, component.description]),
        ]),
      ),
    [packaging, query],
  );

  useEffect(() => {
    setPage(1);
    setOpenKey(null);
  }, [query, tab, category, sort]);

  // Which recipes use each ingredient or packaging set, named in the delete dialog.
  const usedBy = useMemo(() => {
    const ingredientUse = new Map<number, string[]>();
    const packagingUse = new Map<number, string[]>();
    for (const product of products) {
      for (const line of product.recipe) {
        (ingredientUse.get(line.ingredient_id) ?? ingredientUse.set(line.ingredient_id, []).get(line.ingredient_id)!).push(drinkName(product));
      }
      for (const line of product.packaging) {
        (packagingUse.get(line.packaging_id) ?? packagingUse.set(line.packaging_id, []).get(line.packaging_id)!).push(drinkName(product));
      }
    }
    return { ingredientUse, packagingUse };
  }, [products]);

  const toggle = (key: string) => setOpenKey((current) => (current === key ? null : key));

  const activeTotal =
    tab === "ingredients" ? filteredIngredients.length : filteredPackaging.length;
  const pageCount = Math.max(1, Math.ceil(activeTotal / PER_PAGE));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * PER_PAGE;
  const pagedIngredients = filteredIngredients.slice(start, start + PER_PAGE);
  const pagedPackaging = filteredPackaging.slice(start, start + PER_PAGE);


  const totalMatches = filteredIngredients.length + filteredPackaging.length;

  return (
    <>
      <PageHeader
        eyebrow="The costing library"
        title="Ingredients & packaging"
        description="Manage ingredient costs and complete packaging sets. Each set groups all items used for a drink size and shows their combined cost per drink."
        actions={
          <button
            className="bg-primary text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary-active active:bg-primary-active transition-colors focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-2"
            onClick={() =>
              tab === "ingredients"
                ? setIngredientModal("new")
                : setPackagingModal("new")
            }
          >
            <IconPlus size={17} className="mr-1.5" /> Add{" "}
            {tab === "ingredients" ? "ingredient" : "packaging set"}
          </button>
        }
      />

      {error && (
        <div className="bg-red-soft border border-red rounded-lg p-3 text-red text-sm">
          {error}
        </div>
      )}

      <div className="mb-4 flex min-w-0 flex-col gap-3 lg:flex-row lg:items-center">
        <div className="min-w-0 flex-1 lg:max-w-md">
          <SearchField
            value={search}
            onChange={setSearch}
            placeholder="Search ingredients, sets or components…"
            label="Search the costing library"
          />
        </div>
        {tab === "ingredients" && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <label className="flex items-center gap-2 text-sm font-medium text-ink-soft">
              <span>Category</span>
              <select
                value={category}
                onChange={(event) => setCategory(event.target.value)}
                className="bg-surface border border-line rounded-lg px-2 py-1.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-1"
              >
                <option value="all">All categories</option>
                {categories.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <SortSelect sort={sort} options={INGREDIENT_SORT_OPTIONS} onChange={setSort} />
          </div>
        )}
        <p className="min-w-0 text-sm leading-relaxed text-muted lg:flex-1">
          {query
            ? `${totalMatches} result${totalMatches === 1 ? "" : "s"} for “${debouncedSearch.trim()}”`
            : `${ingredients.length} ingredient${ingredients.length === 1 ? "" : "s"} · ${packaging.length} packaging set${packaging.length === 1 ? "" : "s"}`}
        </p>
      </div>

      <section>
        <div className="mb-3 flex flex-wrap items-center gap-4">
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Library section">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "ingredients"}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                tab === "ingredients"
                  ? "bg-accent-soft text-accent-dark"
                  : "text-ink-soft hover:bg-surface-2 hover:text-ink"
              }`}
              onClick={() => setTab("ingredients")}
            >
              <IconCoffee size={15} className="shrink-0" /> Ingredients
              <span className="ml-1 px-1.5 py-0.5 bg-surface-2 text-ink-soft rounded text-xs font-medium">
                {filteredIngredients.length}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "packaging"}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                tab === "packaging"
                  ? "bg-accent-soft text-accent-dark"
                  : "text-ink-soft hover:bg-surface-2 hover:text-ink"
              }`}
              onClick={() => setTab("packaging")}
            >
              <IconMilk size={15} className="shrink-0" /> Packaging
              <span className="ml-1 px-1.5 py-0.5 bg-surface-2 text-ink-soft rounded text-xs font-medium">
                {filteredPackaging.length}
              </span>
            </button>
          </div>
        </div>

        <p className="mb-4 text-sm text-muted">
          {tab === "ingredients"
            ? "Pack price is spread across the pack size, net of waste. For a base you make yourself, use the batch cost and batch yield."
            : "Create a packaging set for a drink size, then add the cup, lid, straw, bag and other components. The set total is added to each recipe that uses it."}
        </p>

        {loading ? (
          <div className="h-32 bg-surface-2 border border-line rounded-lg animate-pulse" />
        ) : (tab === "ingredients" ? filteredIngredients.length : filteredPackaging.length) === 0 ? (
          <div className="rounded-lg border border-line bg-surface px-5 py-10 text-center">
            <p className="mb-4 text-muted">
              {query
                ? tab === "ingredients"
                  ? "No ingredients match this search."
                  : "No packaging sets or components match this search."
                : tab === "ingredients"
                  ? "No ingredients yet."
                  : "No packaging sets yet."}
            </p>
            <button
              className="rounded-lg bg-primary px-4 py-2.5 font-medium text-white hover:bg-primary-active active:bg-primary-active"
              onClick={() =>
                query ? setSearch("") : tab === "ingredients" ? setIngredientModal("new") : setPackagingModal("new")
              }
            >
              {query ? "Clear search" : tab === "ingredients" ? "Add the first ingredient" : "Add the first packaging set"}
            </button>
          </div>
        ) : tab === "ingredients" ? (
          <>
            <div className="overflow-hidden rounded-lg border border-line bg-surface">
              <div
                className={`hidden items-center gap-x-4 border-b border-line bg-surface-2 px-5 py-1.5 text-sm font-medium text-ink-soft md:grid ${INGREDIENT_COLUMNS}`}
              >
                <SortHeader label="Ingredient" sortKey="name" sort={sort} onSort={(key) => setSort((c) => nextSort(c, key))} />
                <SortHeader label="Category" sortKey="category" sort={sort} onSort={(key) => setSort((c) => nextSort(c, key))} />
                <span>Unit</span>
                <SortHeader label="Pack price" sortKey="price" sort={sort} onSort={(key) => setSort((c) => nextSort(c, key))} alignRight />
                <SortHeader label="Cost per unit" sortKey="unitCost" sort={sort} onSort={(key) => setSort((c) => nextSort(c, key))} alignRight />
                <ClearSort active={Boolean(sort)} label="Clear sorting and group by category" onClear={() => setSort(null)} />
              </div>
              <ul className="m-0 list-none divide-y divide-line p-0">
                {pagedIngredients.map((ingredient) => (
                  <IngredientRow
                    key={ingredient.id}
                    ingredient={ingredient}
                    tone={groupTone(ingredient.category, categories)}
                    open={openKey === `i-${ingredient.id}`}
                    onToggle={() => toggle(`i-${ingredient.id}`)}
                    onEdit={() => setIngredientModal(ingredient)}
                    onDelete={() => setPendingDelete({ kind: "ingredient", item: ingredient })}
                  />
                ))}
              </ul>
            </div>
            <Pagination
              page={safePage}
              pageCount={pageCount}
              total={activeTotal}
              pageSize={PER_PAGE}
              onPageChange={setPage}
              label="ingredients"
            />
          </>
        ) : (
          <>
            <div className="overflow-hidden rounded-lg border border-line bg-surface">
              <div
                className={`hidden gap-x-4 border-b border-line bg-surface-2 px-5 py-3 text-sm font-medium text-ink-soft md:grid ${PACKAGING_COLUMNS}`}
                aria-hidden="true"
              >
                <span>Packaging set</span>
                <span>Components</span>
                <span className="text-right">Cost per drink</span>
                <span />
              </div>
              <ul className="m-0 list-none divide-y divide-line p-0">
                {pagedPackaging.map((material) => (
                  <PackagingRow
                    key={material.id}
                    material={material}
                    open={openKey === `p-${material.id}`}
                    onToggle={() => toggle(`p-${material.id}`)}
                    onEdit={() => setPackagingModal(material)}
                    onDelete={() => setPendingDelete({ kind: "packaging", item: material })}
                  />
                ))}
              </ul>
            </div>
            <Pagination
              page={safePage}
              pageCount={pageCount}
              total={activeTotal}
              pageSize={PER_PAGE}
              onPageChange={setPage}
              label="sets"
            />
          </>
        )}

        <IngredientModal
          editing={ingredientModal}
          onClose={() => setIngredientModal(null)}
          onSaved={async (message) => {
            setIngredientModal(null);
            setToast(message);
            await load();
          }}
        />

        <PackagingModal
          editing={packagingModal}
          packagingSets={packaging}
          onClose={() => setPackagingModal(null)}
          onSaved={async (message) => {
            setPackagingModal(null);
            setToast(message);
            await load();
          }}
        />

        {toast && (
          <div className="mt-4 bg-accent-soft text-accent-dark rounded-lg px-3 py-2 text-sm font-medium">
            {toast}
          </div>
        )}

        <DeleteDialog
          pending={pendingDelete}
          blockedBy={pendingDelete?.kind === "ingredient" ? usedBy.ingredientUse.get(pendingDelete.item.id) ?? [] : []}
          packagingUsedBy={pendingDelete?.kind === "packaging" ? usedBy.packagingUse.get(pendingDelete.item.id) ?? [] : []}
          onClose={() => setPendingDelete(null)}
          onConfirm={async () => {
            if (!pendingDelete) return;
            const { kind, item } = pendingDelete;
            try {
              if (kind === "ingredient") await api.deleteIngredient(item.id);
              else await api.deletePackaging(item.id);
              setToast(`${item.name} removed`);
              setOpenKey(null);
              await load();
            } catch (err) {
              setToast(err instanceof Error ? err.message : `Could not delete ${item.name}`);
            } finally {
              setPendingDelete(null);
            }
          }}
        />
      </section>
    </>
  );
}

const detailCls = "flex items-baseline justify-between gap-3 py-2";

function RowActions({ onEdit, onDelete }: { onEdit: () => void; onDelete: () => void }) {
  return (
    <div className="mt-5 flex flex-wrap gap-3 border-t border-line pt-4">
      <button
        type="button"
        className="rounded-lg border border-line-strong bg-surface px-4 py-2.5 font-medium text-ink hover:bg-surface-2"
        onClick={onEdit}
      >
        <IconEdit size={18} /> Edit
      </button>
      <button
        type="button"
        className="rounded-lg border border-line bg-surface px-4 py-2.5 font-medium text-red hover:bg-red-soft"
        onClick={onDelete}
      >
        <IconTrash size={18} /> Delete
      </button>
    </div>
  );
}

function IngredientRow({
  ingredient,
  tone,
  open,
  onToggle,
  onEdit,
  onDelete,
}: {
  ingredient: Ingredient;
  tone: GroupTone;
  open: boolean;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { usable, unitCost } = ingredientCosting(ingredient);
  const unit = unitLabel(ingredient.unit);
  const bodyId = `ingredient-${ingredient.id}-details`;
  const packLabel =
    ingredient.pack_price > 0 ? `${money(ingredient.pack_price)} / ${fmt(ingredient.pack_size)} ${unit}` : "No price yet";
  const unitCostLabel = unitCost !== null ? `${unitMoney(unitCost)} / ${unit}` : "—";

  return (
    <li>
      <button
        type="button"
        className={`grid w-full grid-cols-[minmax(0,1fr)_auto_1.25rem] items-center gap-x-4 px-4 py-4 text-left transition-colors hover:bg-surface-2 sm:px-5 ${INGREDIENT_COLUMNS} ${open ? "bg-surface-2" : ""}`}
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
      >
        <span className="min-w-0">
          <span className="block font-medium text-ink">{ingredient.name}</span>
          <span className="flex items-center gap-2 text-sm text-muted md:hidden">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-sm ${tone.bar}`} aria-hidden="true" />
            {ingredient.category} · {packLabel}
          </span>
        </span>
        <span className="hidden min-w-0 items-center gap-2 text-ink-soft md:flex">
          <span className={`h-2.5 w-2.5 shrink-0 rounded-sm ${tone.bar}`} aria-hidden="true" />
          <span className="truncate">{ingredient.category}</span>
        </span>
        <span className="hidden text-ink-soft md:block">{unit}</span>
        <span className="hidden text-right text-ink-soft [font-variant-numeric:tabular-nums] md:block">{packLabel}</span>
        <span className={`text-right [font-variant-numeric:tabular-nums] ${unitCost === null ? "text-muted" : "font-medium text-ink"}`}>
          {unitCostLabel}
        </span>
        <IconChevronDown
          size={20}
          className={`text-ink-soft transition-transform duration-300 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
        />
      </button>
      <Collapse id={bodyId} open={open}>
        <div className="border-t border-line px-4 py-5 sm:px-5">
          <h3 className="mb-2 text-sm font-medium text-ink-soft">Purchase data</h3>
          <dl className="m-0 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line text-sm md:grid-cols-5">
            {[
              ["Pack price", ingredient.pack_price > 0 ? money(ingredient.pack_price) : "Not set"],
              ["Pack size", `${fmt(ingredient.pack_size)} ${unit}`],
              ["Waste", `${fmt(ingredient.waste_pct || 0, 1)}%`],
              ["Usable per pack", `${fmt(usable)} ${unit}`],
              ["Cost per unit", unitCostLabel],
            ].map(([label, value]) => (
              <div key={label} className="bg-surface-2 px-3 py-2.5 last:col-span-2 md:last:col-span-1">
                <dt className="text-muted">{label}</dt>
                <dd className="m-0 font-medium text-ink [font-variant-numeric:tabular-nums]">{value}</dd>
              </div>
            ))}
          </dl>
          <RowActions onEdit={onEdit} onDelete={onDelete} />
        </div>
      </Collapse>
    </li>
  );
}

function PackagingRow({
  material,
  open,
  onToggle,
  onEdit,
  onDelete,
}: {
  material: PackagingMaterial;
  open: boolean;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const totalCost = packagingTotalCost(material);
  const count = material.components.length;
  const countLabel = `${count} component${count === 1 ? "" : "s"}`;
  const bodyId = `packaging-${material.id}-details`;

  return (
    <li>
      <button
        type="button"
        className={`grid w-full grid-cols-[minmax(0,1fr)_auto_1.25rem] items-center gap-x-4 px-4 py-4 text-left transition-colors hover:bg-surface-2 sm:px-5 ${PACKAGING_COLUMNS} ${open ? "bg-surface-2" : ""}`}
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
      >
        <span className="min-w-0">
          <span className="block font-medium text-ink">{material.name}</span>
          <span className="block text-sm text-muted md:hidden">{countLabel}</span>
        </span>
        <span className="hidden text-ink-soft md:block">{countLabel}</span>
        <span className={`text-right [font-variant-numeric:tabular-nums] ${totalCost === null ? "text-muted" : "font-medium text-ink"}`}>
          {totalCost !== null ? money(totalCost) : "Incomplete"}
        </span>
        <IconChevronDown
          size={20}
          className={`text-ink-soft transition-transform duration-300 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
        />
      </button>
      <Collapse id={bodyId} open={open}>
        <div className="border-t border-line px-4 py-5 sm:px-5">
          <div className="max-w-2xl">
            <div>
              <h3 className="mb-2 text-sm font-medium text-ink-soft">Components per drink</h3>
              {material.description && <p className="mb-2 text-sm text-muted">{material.description}</p>}
              <dl className="m-0 divide-y divide-line rounded-lg bg-surface-2 px-3 text-sm">
                {material.components.map((component) => {
                  const net = component.pack_size * (1 - component.waste_pct / 100);
                  const cost =
                    component.pack_price > 0 && net > 0 ? (component.pack_price / net) * component.qty_needed : null;
                  return (
                    <div key={component.id} className={detailCls}>
                      <dt className="min-w-0 text-ink">
                        {component.name}{" "}
                        <span className="text-muted">
                          × {fmt(component.qty_needed)} {unitLabel(component.unit)}
                        </span>
                      </dt>
                      <dd className={`m-0 shrink-0 [font-variant-numeric:tabular-nums] ${cost === null ? "text-red" : "text-ink"}`}>
                        {cost === null ? "No price" : money(cost)}
                      </dd>
                    </div>
                  );
                })}
                <div className={detailCls}>
                  <dt className="font-medium text-ink">Set total</dt>
                  <dd className="m-0 font-medium text-ink [font-variant-numeric:tabular-nums]">
                    {totalCost === null ? "Incomplete" : money(totalCost)}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
          <RowActions onEdit={onEdit} onDelete={onDelete} />
        </div>
      </Collapse>
    </li>
  );
}

function DeleteDialog({
  pending,
  blockedBy,
  packagingUsedBy,
  onClose,
  onConfirm,
}: {
  pending: { kind: "ingredient"; item: Ingredient } | { kind: "packaging"; item: PackagingMaterial } | null;
  blockedBy: string[];
  packagingUsedBy: string[];
  onClose: () => void;
  onConfirm: () => void;
}) {
  const isIngredient = pending?.kind === "ingredient";
  // Recipes restrict deleting an ingredient they use, so say which ones instead of failing.
  const blocked = isIngredient && blockedBy.length > 0;
  return (
    <Modal
      open={Boolean(pending)}
      title={blocked ? "This ingredient is in use" : isIngredient ? "Remove ingredient?" : "Remove packaging set?"}
      onClose={onClose}
    >
      <p className="leading-relaxed text-ink">
        {blocked ? (
          <>
            <strong>{pending?.item.name}</strong> is used in {blockedBy.join(", ")}. Remove it from{" "}
            {blockedBy.length === 1 ? "that recipe" : "those recipes"} first, then delete it here.
          </>
        ) : isIngredient ? (
          <>
            <strong>{pending?.item.name}</strong> will be removed from the costing library. Past closings keep their numbers.
          </>
        ) : (
          <>
            <strong>{pending?.item.name}</strong> will be removed from the library
            {packagingUsedBy.length > 0
              ? ` and from ${packagingUsedBy.join(", ")}, which will no longer include its cost.`
              : "."}
          </>
        )}
      </p>
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <button
          className="min-h-11 rounded-lg border border-line-strong bg-surface px-5 py-2.5 font-medium text-ink hover:bg-surface-2"
          onClick={onClose}
        >
          {blocked ? "OK" : "Keep it"}
        </button>
        {!blocked && (
          <button
            className="min-h-11 rounded-lg bg-red px-5 py-2.5 font-medium text-white hover:bg-red-dark"
            onClick={onConfirm}
          >
            {isIngredient ? "Remove ingredient" : "Remove set"}
          </button>
        )}
      </div>
    </Modal>
  );
}
