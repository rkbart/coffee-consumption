import { useState } from "react";
import { Link } from "react-router-dom";
import Pagination from "./Pagination";
import { formatDate, formatTime } from "../lib";
import type { CountListRow } from "../types";

const PAGE_SIZE = 10;
// Five even columns on wider screens, so the row uses the full width without a gap in the middle.
const COUNT_COLUMNS = "grid grid-cols-[minmax(0,1fr)_4.5rem_4.5rem] items-center gap-3 md:grid-cols-5";

/**
 * Saved counts, newest first: date, time, who prepared it, and how many items came out
 * short (red) or over (green). Rows open the count on the Daily count page; pass
 * onSelect to open it in place instead.
 */
export default function CountsList({
  rows,
  activeId,
  onSelect,
}: {
  rows: CountListRow[];
  activeId?: number | null;
  onSelect?: (row: CountListRow) => void;
}) {
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const paged = rows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  return (
    <div>
      <div className={`${COUNT_COLUMNS} border-b border-line px-2 pb-2 text-sm font-medium text-ink-soft`}>
        <span className="md:hidden">Count</span>
        <span className="hidden md:block">Date</span>
        <span className="hidden md:block">Time</span>
        <span className="hidden md:block">Prepared by</span>
        <span className="text-right md:text-center">Short</span>
        <span className="text-right md:text-center">Over</span>
      </div>
      <ul>
        {paged.map((row) => {
          const active = row.id === activeId;
          const cells = (
            <>
              <span className="min-w-0 md:contents">
                <span className="block font-medium text-ink md:font-normal">{formatDate(row.date)}</span>
                <span className="text-sm text-muted md:text-base md:text-ink">{formatTime(row.counted_at)}</span>
                <span className="block truncate text-sm text-muted md:text-base md:font-medium md:text-ink">
                  <span className="md:hidden">by </span>
                  {row.prepared_by || "Not recorded"}
                </span>
              </span>
              <span className={`text-right font-semibold md:text-center ${row.short_count ? "text-red" : "text-muted"}`}>
                {row.short_count}
              </span>
              <span className={`text-right font-semibold md:text-center ${row.over_count ? "text-green" : "text-muted"}`}>
                {row.over_count}
              </span>
            </>
          );
          const className = `${COUNT_COLUMNS} w-full min-h-11 border-b border-line/60 px-2 py-3 text-left transition-colors hover:bg-surface-2 ${
            active ? "bg-surface-2" : ""
          }`;
          const label = `${formatDate(row.date)}, ${formatTime(row.counted_at)} count by ${row.prepared_by || "unknown"}: ${row.short_count} short, ${row.over_count} over`;
          return (
            <li key={row.id}>
              {onSelect ? (
                <button type="button" className={className} aria-pressed={active} aria-label={label} onClick={() => onSelect(row)}>
                  {cells}
                </button>
              ) : (
                <Link className={className} aria-label={label} to={`/inventory?date=${row.date}&id=${row.id}`}>
                  {cells}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
      {pageCount > 1 && (
        <Pagination page={safePage} pageCount={pageCount} total={rows.length} pageSize={PAGE_SIZE} onPageChange={setPage} label="counts" />
      )}
    </div>
  );
}
