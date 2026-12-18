import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import Collapse from "../components/Collapse";
import PageHeader from "../components/PageHeader";
import Modal from "../components/Modal";
import Pagination from "../components/Pagination";
import SearchField from "../components/SearchField";
import { useDebouncedValue } from "../hooks";
import { api } from "../api";
import type { ClosingDetail, ClosingSummary } from "../types";
import { fmt, fmtStockVariance, formatDate, formatTime, unitLabel } from "../lib";
import { IconChevronDown, IconTrash } from "../components/Icons";

const PER_PAGE = 10;
// Phones: count | short | over | chevron. Wider: date | time | prepared by | short | over | chevron.
const ROW_COLUMNS =
  "grid grid-cols-[minmax(0,1fr)_3.5rem_3.5rem_1.25rem] items-center gap-3 md:grid-cols-[repeat(5,minmax(0,1fr))_1.25rem]";

export default function History() {
  const { id } = useParams();
  const navigate = useNavigate();
  const openId = id ? Number(id) : null;

  const [closings, setClosings] = useState<ClosingSummary[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [details, setDetails] = useState<Record<number, ClosingDetail>>({});
  const [error, setError] = useState("");
  const [pendingDelete, setPendingDelete] = useState<ClosingSummary | null>(null);
  const [toast, setToast] = useState("");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 250);
  const [page, setPage] = useState(1);

  const query = debouncedSearch.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      closings.filter(
        (c) =>
          !query ||
          `${c.date} ${formatDate(c.date)} ${formatDate(c.date, "long")} ${formatTime(c.counted_at)} ${c.prepared_by} ${c.notes}`
            .toLowerCase()
            .includes(query),
      ),
    [closings, query],
  );
  const pageCount = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
  const safePage = Math.min(page, pageCount);
  const paged = filtered.slice((safePage - 1) * PER_PAGE, safePage * PER_PAGE);

  useEffect(() => {
    setPage(1);
  }, [query]);

  // A link straight to a count (/history/12) shows the page it is on.
  useEffect(() => {
    if (!openId) return;
    const index = filtered.findIndex((row) => row.id === openId);
    if (index >= 0) setPage(Math.floor(index / PER_PAGE) + 1);
    // Only when the open count or the list changes, not on every search keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId, closings]);

  useEffect(() => {
    api
      .closings()
      .then(setClosings)
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load history"))
      .finally(() => setLoaded(true));
  }, []);

  // Load a count's lines the first time it is opened.
  useEffect(() => {
    if (!openId || details[openId]) return;
    let ignore = false;
    api
      .closing(openId)
      .then((row) => {
        if (!ignore && row) setDetails((current) => ({ ...current, [openId]: row }));
      })
      .catch((err) => {
        if (!ignore) setError(err instanceof Error ? err.message : "Could not load this count");
      });
    return () => {
      ignore = true;
    };
  }, [openId, details]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 2600);
    return () => clearTimeout(timer);
  }, [toast]);

  const toggle = (rowId: number) => navigate(openId === rowId ? "/history" : `/history/${rowId}`, { replace: true });

  const remove = async () => {
    if (!pendingDelete) return;
    try {
      await api.deleteClosing(pendingDelete.id);
      setClosings(await api.closings());
      setToast("Count deleted");
      if (openId === pendingDelete.id) navigate("/history", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the count");
    } finally {
      setPendingDelete(null);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="The record"
        title="History"
        description="Every saved count, newest first. Open one to see what was counted and sold."
      />

      {error && <div className="mb-5 rounded-lg border border-red bg-red-soft px-4 py-3">{error}</div>}

      {loaded && closings.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-line bg-surface py-12 text-center">
          <h2 className="text-lg font-medium text-ink">No counts saved yet</h2>
          <p className="mx-auto mt-1 max-w-xs text-sm text-muted">Finish a daily count and save it to start the history.</p>
          <Link
            className="mt-4 min-h-11 rounded-lg bg-primary px-4 py-2.5 font-medium text-white hover:bg-primary-active"
            to="/inventory"
          >
            Go to Daily count
          </Link>
        </div>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <SearchField value={search} onChange={setSearch} placeholder="Search date, name or note…" label="Search history" />
            <span className="text-sm text-muted" aria-live="polite">
              {query ? `${filtered.length} of ${closings.length} counts` : `${closings.length} counts`}
            </span>
          </div>

          <div className="overflow-hidden rounded-lg border border-line bg-surface">
            <div className={`${ROW_COLUMNS} border-b border-line bg-surface-2 px-4 py-3 text-sm font-medium text-ink-soft sm:px-5`}>
              <span className="md:hidden">Count</span>
              <span className="hidden md:block">Date</span>
              <span className="hidden md:block">Time</span>
              <span className="hidden md:block">Prepared by</span>
              <span className="text-right md:text-center">Short</span>
              <span className="text-right md:text-center">Over</span>
              <span />
            </div>

            {filtered.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-muted">No counts match “{debouncedSearch.trim()}”.</p>
            ) : (
              <ul className="divide-y divide-line">
                {paged.map((row) => (
                  <HistoryRow
                    key={row.id}
                    row={row}
                    detail={details[row.id]}
                    open={row.id === openId}
                    onToggle={() => toggle(row.id)}
                    onDelete={() => setPendingDelete(row)}
                  />
                ))}
              </ul>
            )}
          </div>

          {pageCount > 1 && (
            <Pagination page={safePage} pageCount={pageCount} total={filtered.length} pageSize={PER_PAGE} onPageChange={setPage} label="counts" />
          )}
        </>
      )}

      <Modal
        open={pendingDelete !== null}
        title="Delete this count?"
        subtitle="This removes the saved snapshot permanently."
        onClose={() => setPendingDelete(null)}
      >
        <p className="mb-4 text-ink">
          {pendingDelete
            ? `The ${formatTime(pendingDelete.counted_at)} count on ${formatDate(pendingDelete.date, "long")} will no longer appear in History or the Ending report.`
            : ""}
        </p>
        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3">
          <button
            type="button"
            className="min-h-11 rounded-lg border border-line bg-surface px-4 py-2 font-medium text-ink hover:bg-surface-2"
            onClick={() => setPendingDelete(null)}
          >
            Keep it
          </button>
          <button type="button" className="min-h-11 rounded-lg bg-red px-4 py-2 font-medium text-white hover:bg-red-dark" onClick={remove}>
            Delete count
          </button>
        </div>
      </Modal>

      {toast && <div className="fixed bottom-4 right-4 z-50 rounded-lg bg-ink px-4 py-2 text-white shadow-lg">{toast}</div>}
    </>
  );
}

function HistoryRow({
  row,
  detail,
  open,
  onToggle,
  onDelete,
}: {
  row: ClosingSummary;
  detail?: ClosingDetail;
  open: boolean;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const bodyId = `count-${row.id}`;
  const cups = detail?.sales.reduce((sum, sale) => sum + sale.quantity, 0) ?? 0;

  return (
    <li>
      <button
        type="button"
        className={`${ROW_COLUMNS} w-full px-4 py-4 text-left transition-colors hover:bg-surface-2 sm:px-5 ${open ? "bg-surface-2" : ""}`}
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
      >
        <span className="min-w-0 md:contents">
          <span className="block font-medium text-ink md:font-normal">{formatDate(row.date)}</span>
          <span className="text-sm text-muted md:text-base md:text-ink">{formatTime(row.counted_at)}</span>
          <span className="block truncate text-sm text-muted md:text-base md:font-medium md:text-ink">
            <span className="md:hidden">by </span>
            {row.prepared_by || "Not recorded"}
          </span>
        </span>
        <span className={`text-right font-semibold md:text-center ${row.short_count ? "text-red" : "text-muted"}`}>{row.short_count}</span>
        <span className={`text-right font-semibold md:text-center ${row.over_count ? "text-green" : "text-muted"}`}>{row.over_count}</span>
        <IconChevronDown size={20} className={`text-ink-soft transition-transform duration-300 ${open ? "rotate-180" : ""}`} />
      </button>

      <Collapse id={bodyId} open={open}>
        <div className="flex flex-col gap-6 border-t border-line px-4 py-5 sm:px-5">
          {!detail ? (
            <p className="text-sm text-muted">Loading…</p>
          ) : (
            <>
              {detail.notes && (
                <p className="text-ink-soft">
                  <span className="font-medium text-ink">Note:</span> {detail.notes}
                </p>
              )}

              <div className="overflow-x-auto">
                <table className="w-full min-w-[52rem] border-collapse text-sm [font-variant-numeric:tabular-nums]">
                  <thead>
                    <tr className="whitespace-nowrap border-b border-line text-ink-soft">
                      <th className="pb-2 text-left font-medium">Ingredient</th>
                      {["Opening", "Delivered", "Waste", "Closing", "Actual use", "Theoretical use", "Variance"].map((label) => (
                        <th key={label} className="pb-2 text-right font-medium">
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {detail.lines.map((line) => (
                      <tr key={line.id} className="border-b border-line/60">
                        <td className="py-2.5">
                          <span className="font-medium text-ink">{line.ingredient_name}</span>{" "}
                          <span className="text-muted">{unitLabel(line.unit)}</span>
                        </td>
                        <td className="py-2.5 text-right">{fmt(line.opening)}</td>
                        <td className="py-2.5 text-right">{fmt(line.deliveries)}</td>
                        <td className="py-2.5 text-right">{fmt(line.waste)}</td>
                        <td className="py-2.5 text-right">{fmt(line.closing)}</td>
                        <td className="py-2.5 text-right font-medium text-ink">{fmt(line.actual_usage)}</td>
                        <td className="py-2.5 text-right">{fmt(line.theoretical_usage)}</td>
                        <td
                          className={`py-2.5 text-right font-semibold ${
                            line.variance > 0 ? "text-red" : line.variance < 0 ? "text-green" : "text-muted"
                          }`}
                        >
                          {fmtStockVariance(line.variance)} {unitLabel(line.unit)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div>
                <h3 className="mb-2 font-medium text-ink">
                  Drinks sold <span className="font-normal text-muted">· {fmt(cups)} cups</span>
                </h3>
                {detail.sales.length === 0 ? (
                  <p className="text-sm text-muted">No drinks were recorded with this count.</p>
                ) : (
                  <ul className="grid grid-cols-1 gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
                    {detail.sales.map((sale) => (
                      <li key={sale.id} className="flex items-baseline justify-between gap-3 border-b border-line/60 py-2">
                        <span className="min-w-0 text-ink">
                          {sale.product_name} {sale.size_label && <span className="text-sm text-muted">{sale.size_label}</span>}
                        </span>
                        <span className="font-medium text-ink [font-variant-numeric:tabular-nums]">{fmt(sale.quantity)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <Link
                  to={`/inventory?date=${row.date}&id=${row.id}`}
                  className="inline-flex min-h-11 items-center rounded-lg border border-line-strong bg-surface px-4 py-2 font-medium text-ink hover:bg-surface-2"
                >
                  Open in Daily count
                </Link>
                <button
                  type="button"
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-line px-4 py-2 font-medium text-red hover:bg-red-soft"
                  onClick={onDelete}
                >
                  <IconTrash size={16} /> Delete count
                </button>
              </div>
            </>
          )}
        </div>
      </Collapse>
    </li>
  );
}
