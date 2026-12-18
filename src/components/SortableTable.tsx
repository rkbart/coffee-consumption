import { IconChevronDown, IconClose } from "./Icons";

/** Shared pieces of the accordion tables on Recipes and the Costing library. */

export type SortState<K extends string> = { key: K; dir: "asc" | "desc" } | null;

// "8 oz" before "12 oz": compare the numbers inside labels as numbers.
export const compareText = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/**
 * Sorts rows by the chosen column. Rows without a value always go last, whatever the
 * direction; ties fall back to `tiebreak`.
 */
export function sortRows<T, K extends string>(
  rows: T[],
  sort: { key: K; dir: "asc" | "desc" },
  value: (row: T, key: K) => string | number | null,
  tiebreak: (a: T, b: T) => number,
): T[] {
  const keyed = rows.map((row) => ({ row, value: value(row, sort.key) }));
  keyed.sort((a, b) => {
    if (a.value === null || b.value === null) {
      if (a.value === b.value) return tiebreak(a.row, b.row);
      return a.value === null ? 1 : -1;
    }
    const order =
      typeof a.value === "number" && typeof b.value === "number"
        ? a.value - b.value
        : compareText(String(a.value), String(b.value));
    return (sort.dir === "asc" ? order : -order) || tiebreak(a.row, b.row);
  });
  return keyed.map((entry) => entry.row);
}

/** Clicking a header sorts ascending, clicking it again flips the direction. */
export const nextSort = <K extends string>(current: SortState<K>, key: K): SortState<K> => ({
  key,
  dir: current?.key === key && current.dir === "asc" ? "desc" : "asc",
});

export function SortHeader<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  alignRight,
}: {
  label: string;
  sortKey: K;
  sort: SortState<K>;
  onSort: (key: K) => void;
  alignRight?: boolean;
}) {
  const active = sort?.key === sortKey ? sort.dir : null;
  const hint =
    active === "asc" ? "Sorted ascending, click for descending" : active === "desc" ? "Sorted descending, click for ascending" : "Sort ascending";
  return (
    <button
      type="button"
      title={hint}
      // Right-aligned columns put the arrow before the label so the label lines up with the numbers below.
      className={`group -mx-2 flex min-h-9 items-center gap-1 whitespace-nowrap rounded-md px-2 hover:bg-surface hover:text-ink ${alignRight ? "ml-auto flex-row-reverse" : ""} ${active ? "text-ink" : ""}`}
      aria-label={`Sort by ${label.toLowerCase()}${active === "asc" ? ", now ascending" : active === "desc" ? ", now descending" : ""}`}
      onClick={() => onSort(sortKey)}
    >
      {label}
      {/* Only the sorted column shows its arrow; others hint on hover. It always keeps its space so nothing shifts. */}
      <IconChevronDown
        size={14}
        className={`shrink-0 transition-transform ${active ? "" : "opacity-0 group-hover:opacity-40"} ${active === "asc" ? "rotate-180" : ""}`}
      />
    </button>
  );
}

/** The ✕ at the end of the header row; keeps the column even when there is no sort. */
export function ClearSort({ active, label, onClear }: { active: boolean; label: string; onClear: () => void }) {
  if (!active) return <span />;
  return (
    <button
      type="button"
      className="flex h-9 w-full items-center justify-center rounded-md text-ink-soft hover:bg-surface hover:text-ink"
      aria-label={label}
      title="Clear sorting"
      onClick={onClear}
    >
      <IconClose size={14} />
    </button>
  );
}

/** Phones have no table headers, so sorting is a menu there. Options are "key:dir"; "" means no sort. */
export function SortSelect<K extends string>({
  sort,
  options,
  onChange,
}: {
  sort: SortState<K>;
  options: { value: string; label: string }[];
  onChange: (sort: SortState<K>) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-sm font-medium text-ink-soft md:hidden">
      <span>Sort by</span>
      <select
        value={sort ? `${sort.key}:${sort.dir}` : ""}
        onChange={(event) => {
          const [key, dir] = event.target.value.split(":");
          onChange(key ? { key: key as K, dir: dir as "asc" | "desc" } : null);
        }}
        className="bg-surface border border-line rounded-lg px-2 py-1.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-1"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

// Matte tones for groups; class names are literal so Tailwind keeps them.
const groupTones = [
  { bar: "bg-accent", chip: "bg-accent-soft text-accent-dark" },
  { bar: "bg-sand", chip: "bg-sand-soft text-sand" },
  { bar: "bg-teal", chip: "bg-teal-soft text-teal" },
  { bar: "bg-plum", chip: "bg-plum-soft text-plum" },
  { bar: "bg-ochre", chip: "bg-ochre-soft text-ochre" },
  { bar: "bg-green", chip: "bg-green-soft text-green" },
];

export type GroupTone = (typeof groupTones)[number];

/** Colored by position among all groups (sorted), so filtering never changes a group's color. */
export function groupTone(group: string, allGroups: string[]): GroupTone {
  return groupTones[Math.max(0, allGroups.indexOf(group)) % groupTones.length];
}
