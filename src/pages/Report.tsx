import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import CountsList from "../components/CountsList";
import { ClearSort, SortHeader, compareText, nextSort, sortRows, type SortState } from "../components/SortableTable";
import { api } from "../api";
import type { EndingReport, ReportLine, ReportPeriod } from "../types";
import {
  fmt,
  fmtStockVariance,
  formatDateRange,
  reportRange,
  shortOverCounts,
  unitLabel,
} from "../lib";
import { IconChevronDown, IconInventory, IconPrinter, IconReport, IconShare } from "../components/Icons";

const FIELD =
  "min-h-11 rounded-lg border border-line bg-surface px-3 py-2 text-ink focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-1";

const SALES_PREVIEW = 8;

type SalesKey = "name" | "size" | "cups";
type StockKey = "name" | "opening" | "deliveries" | "waste" | "ending" | "actual" | "theoretical" | "variance";

const STOCK_COLUMNS: { key: StockKey; label: string }[] = [
  { key: "name", label: "Ingredient" },
  { key: "opening", label: "Opening" },
  { key: "deliveries", label: "Delivered" },
  { key: "waste", label: "Waste" },
  { key: "ending", label: "Ending" },
  { key: "actual", label: "Actual use" },
  { key: "theoretical", label: "Theoretical use" },
  { key: "variance", label: "Variance" },
];

// Variance sorts as displayed: shortages (minus) first when ascending.
const stockValue = (line: ReportLine, key: Exclude<StockKey, "name">) =>
  ({
    opening: line.opening,
    deliveries: line.deliveries,
    waste: line.waste,
    ending: line.ending_stock,
    actual: line.actual_usage,
    theoretical: line.theoretical_usage,
    variance: -line.variance,
  })[key];

const PERIODS: { id: ReportPeriod; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "week", label: "This week" },
  { id: "last-week", label: "Last week" },
  { id: "month", label: "This month" },
  { id: "last-month", label: "Last month" },
  { id: "year", label: "This year" },
  { id: "ytd", label: "Year to date" },
  { id: "last-30", label: "Last 30 days" },
  { id: "custom", label: "Custom" },
];

const isISODate = (value: string | null): value is string =>
  Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));

const isReportPeriod = (value: string | null): value is ReportPeriod =>
  PERIODS.some((period) => period.id === value);

const timestamp = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

export default function Report() {
  const [searchParams, setSearchParams] = useSearchParams();

  const initialPeriod = isReportPeriod(searchParams.get("period"))
    ? (searchParams.get("period") as ReportPeriod)
    : searchParams.get("from")
      ? "custom"
      : "month";
  const initialRange = reportRange(initialPeriod === "custom" ? "month" : initialPeriod);
  const initialFrom = isISODate(searchParams.get("from"))
    ? (searchParams.get("from") as string)
    : initialRange.from;
  const initialTo = isISODate(searchParams.get("to"))
    ? (searchParams.get("to") as string)
    : initialRange.to;

  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const [period, setPeriod] = useState<ReportPeriod>(initialPeriod);
  const [report, setReport] = useState<EndingReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [shareLabel, setShareLabel] = useState("Copy link");

  useEffect(() => {
    const next = new URLSearchParams({ from, to, period });
    setSearchParams(next, { replace: true });
  }, [from, to, period, setSearchParams]);

  useEffect(() => {
    if (!isISODate(from) || !isISODate(to)) {
      setError("Choose a valid start and end date.");
      setReport(null);
      setLoading(false);
      return;
    }
    if (from > to) {
      setError("The start date must be on or before the end date.");
      setReport(null);
      setLoading(false);
      return;
    }

    let ignore = false;
    setLoading(true);
    setError("");
    api
      .report(from, to)
      .then((next) => {
        if (!ignore) setReport(next);
      })
      .catch((err) => {
        if (!ignore) {
          setError(err instanceof Error ? err.message : "Could not load the report");
          setReport(null);
        }
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [from, to]);

  useEffect(() => {
    if (shareLabel === "Copy link") return;
    const timer = setTimeout(() => setShareLabel("Copy link"), 2200);
    return () => clearTimeout(timer);
  }, [shareLabel]);

  const applyPeriod = (next: ReportPeriod) => {
    setPeriod(next);
    if (next === "custom") return;
    const range = reportRange(next);
    setFrom(range.from);
    setTo(range.to);
  };

  const setDate = (side: "from" | "to", value: string) => {
    if (!value) return;
    setPeriod("custom");
    if (side === "from") setFrom(value);
    else setTo(value);
  };

  const share = async () => {
    const url = new URL(window.location.href);
    url.searchParams.set("from", from);
    url.searchParams.set("to", to);
    url.searchParams.set("period", period);
    try {
      await navigator.clipboard.writeText(url.toString());
      setShareLabel("Link copied");
    } catch {
      window.prompt("Copy this report link", url.toString());
    }
  };

  const [stockSort, setStockSort] = useState<SortState<StockKey>>(null);
  const [salesSort, setSalesSort] = useState<SortState<SalesKey>>(null);
  const [showAllSales, setShowAllSales] = useState(false);

  const stockLines = useMemo(() => {
    const lines = report?.lines ?? [];
    const byName = (a: ReportLine, b: ReportLine) => compareText(a.name, b.name);
    // Unsorted: biggest shortages first, so problems are at the top.
    if (!stockSort) return [...lines].sort((a, b) => b.variance - a.variance || byName(a, b));
    return sortRows(lines, stockSort, (line, key) => (key === "name" ? line.name : stockValue(line, key)), byName);
  }, [report, stockSort]);

  const sortedSales = useMemo(() => {
    const sales = report?.sales ?? [];
    if (!salesSort) return sales;
    return sortRows(
      sales,
      salesSort,
      (sale, key) => (key === "name" ? sale.product_name : key === "size" ? sale.size_label || null : sale.quantity),
      (a, b) => compareText(a.product_name, b.product_name),
    );
  }, [report, salesSort]);
  const visibleSales = showAllSales ? sortedSales : sortedSales.slice(0, SALES_PREVIEW);
  const totals = shortOverCounts(report?.lines ?? []);

  const empty = report && report.closing_count === 0;

  return (
    <div className="flex flex-col gap-5">
      <div className="print:block hidden">
        <div className="flex items-start justify-between mb-6">
          <div>
            <strong className="text-lg font-serif font-medium text-ink">Brew Ledger</strong>
            <span className="text-muted">Ending report · consumption &amp; variance</span>
          </div>
          <div>
            <strong className="text-ink">{formatDateRange(from, to)}</strong>
            <span className="text-muted block">
              {report ? `Generated ${timestamp(report.generated_at)}` : ""}
            </span>
          </div>
        </div>
      </div>

      <div className="print:hidden">
        <PageHeader
          eyebrow="The ending report"
          title="Consumption &amp; variance"
          description="Stock movement, drinks sold and every count saved in a period."
          actions={
            <>
              <button
                type="button"
                className="bg-surface border border-line rounded-lg px-4 py-2 text-sm font-medium text-ink-soft hover:bg-surface-2 hover:text-ink transition-colors disabled:opacity-50 disabled:pointer-events-none"
                onClick={share}
                disabled={!report}
                title="Copy a link to this exact date range"
              >
                <IconShare size={16} className="mr-2" /> {shareLabel}
              </button>
              <button
                type="button"
                className="bg-primary text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary-active active:bg-primary-active transition-colors disabled:opacity-50 disabled:pointer-events-none"
                onClick={() => window.print()}
                disabled={!report || loading}
              >
                <IconPrinter size={16} className="mr-2" /> Print report
              </button>
            </>
          }
        />
      </div>

      <section className="flex flex-wrap items-end gap-3 rounded-lg border border-line bg-surface px-4 py-3 print:hidden" aria-label="Report period">
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium text-ink-soft">Period</span>
          <select
            value={period}
            onChange={(event) => applyPeriod(event.target.value as ReportPeriod)}
            className={FIELD}
          >
            {PERIODS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium text-ink-soft">From</span>
          <input type="date" value={from} onChange={(event) => setDate("from", event.target.value)} className={FIELD} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium text-ink-soft">To</span>
          <input type="date" value={to} onChange={(event) => setDate("to", event.target.value)} className={FIELD} />
        </label>
      </section>

      {error && (
        <div className="bg-red-soft border border-red rounded-lg px-4 py-3">{error}</div>
      )}

      {!report && loading ? (
        <div className="bg-surface border border-line rounded-lg h-96 flex items-center justify-center" />
      ) : report ? (
        <article className="bg-surface border border-line rounded-lg overflow-hidden" aria-busy={loading}>
          <header className="flex flex-col gap-3 border-b border-line px-5 py-5 sm:flex-row sm:items-start sm:justify-between sm:px-6 sm:py-6">
            <div className="min-w-0">
              <h2 className="text-lg font-medium text-ink">
                {formatDateRange(report.from, report.to)}
              </h2>
              <p className="mt-0.5 text-sm text-muted">
                {report.closing_count === 0
                  ? "No closings saved in this period."
                  : `${report.closing_count} count${report.closing_count === 1 ? "" : "s"} · ${fmt(report.total_cups)} cups sold`}
              </p>
            </div>
            {report.closing_count > 0 && (
              <div className="flex flex-wrap gap-2 text-sm font-medium">
                <span className="rounded-full bg-red-soft px-3 py-1 text-red">{totals.short_count} short</span>
                <span className="rounded-full bg-green-soft px-3 py-1 text-green">{totals.over_count} over</span>
              </div>
            )}
          </header>

          {empty ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <span className="mb-3 text-accent-soft"><IconReport size={26} /></span>
              <h2 className="text-lg font-serif font-medium text-ink">No closings in this range</h2>
              <p className="mt-1 text-muted text-sm max-w-xs mx-auto">
                Widen the date range or save a daily closing to start the report.
              </p>
              <div className="mt-4 flex gap-2 print:hidden">
                <Link className="bg-primary text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary-active active:bg-primary-active transition-colors inline-flex items-center gap-2" to="/inventory">
                  <IconInventory size={16} /> Go to the count sheet
                </Link>
                <button
                  type="button"
                  className="bg-surface border border-line rounded-lg px-4 py-2 text-sm font-medium text-ink-soft hover:bg-surface-2 hover:text-ink transition-colors print:hidden"
                  onClick={() => {
                    const range = reportRange("last-30");
                    setFrom(range.from);
                    setTo(range.to);
                    setPeriod("last-30");
                  }}
                >
                  Show the last 30 days
                </button>
              </div>
            </div>
          ) : (
            <>
              <section className="px-5 py-6 sm:px-6">
                <h3 className="mb-1 text-lg font-medium text-ink">Stock movement &amp; variance</h3>
                <p className="mb-4 text-sm text-muted">
                  Opening is from the first count in the period, ending from the last. A minus (red) means stock is short; a plus (green) means stock is over.
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[52rem] border-collapse text-sm">
                    <thead>
                      <tr className="whitespace-nowrap border-b border-line text-left text-ink-soft">
                        {STOCK_COLUMNS.map((column, index) => (
                          <th key={column.key} className={`pb-2 font-medium ${index ? "text-right" : ""}`}>
                            <SortHeader label={column.label} sortKey={column.key} sort={stockSort} onSort={(key) => setStockSort(nextSort(stockSort, key))} alignRight={index > 0} />
                          </th>
                        ))}
                        <th className="w-9 pb-2">
                          <ClearSort active={Boolean(stockSort)} label="Clear stock sorting" onClear={() => setStockSort(null)} />
                        </th>
                      </tr>
                    </thead>
                    <tbody className="[font-variant-numeric:tabular-nums]">
                      {stockLines.map((line) => (
                        <tr key={`${line.ingredient_id}-${line.name}-${line.unit}`} className="border-b border-line/60">
                          <td className="py-3">
                            <span className="font-medium text-ink">{line.name}</span>{" "}
                            <span className="text-muted">{unitLabel(line.unit)}</span>
                          </td>
                          <td className="py-3 text-right">{fmt(line.opening)}</td>
                          <td className="py-3 text-right">{fmt(line.deliveries)}</td>
                          <td className="py-3 text-right">{fmt(line.waste)}</td>
                          <td className="py-3 text-right">{fmt(line.ending_stock)}</td>
                          <td className="py-3 text-right font-medium text-ink">{fmt(line.actual_usage)}</td>
                          <td className="py-3 text-right">{fmt(line.theoretical_usage)}</td>
                          <td
                            className={`py-3 text-right font-semibold ${
                              line.variance > 0 ? "text-red" : line.variance < 0 ? "text-green" : "text-muted"
                            }`}
                          >
                            {fmtStockVariance(line.variance)} {unitLabel(line.unit)}
                          </td>
                          <td />
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="border-t border-line px-5 py-6 sm:px-6">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-lg font-medium text-ink">Drinks sold</h3>
                  <span className="rounded-full bg-surface-2 px-3 py-1 text-sm font-medium text-ink">{fmt(report.total_cups)} cups</span>
                </div>
                {report.sales.length === 0 ? (
                  <p className="text-sm text-muted">No drinks were recorded in this period.</p>
                ) : (
                  <>
                    <table className="w-full border-collapse text-sm">
                      <thead>
                        <tr className="whitespace-nowrap border-b border-line text-left text-ink-soft">
                          <th className="pb-2 font-medium">
                            <SortHeader label="Drink" sortKey="name" sort={salesSort} onSort={(key) => setSalesSort(nextSort(salesSort, key))} />
                          </th>
                          <th className="pb-2 font-medium">
                            <SortHeader label="Size" sortKey="size" sort={salesSort} onSort={(key) => setSalesSort(nextSort(salesSort, key))} />
                          </th>
                          <th className="pb-2 text-right font-medium">
                            <SortHeader label="Cups" sortKey="cups" sort={salesSort} onSort={(key) => setSalesSort(nextSort(salesSort, key))} alignRight />
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleSales.map((sale) => (
                          <tr key={`${sale.product_name}-${sale.size_label}`} className="border-b border-line/60">
                            <td className="py-3 text-ink">{sale.product_name}</td>
                            <td className="py-3 text-muted">{sale.size_label || "—"}</td>
                            <td className="py-3 text-right font-medium text-ink [font-variant-numeric:tabular-nums]">{fmt(sale.quantity)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {sortedSales.length > SALES_PREVIEW && (
                      <button
                        type="button"
                        className="mx-auto mt-3 flex min-h-11 items-center gap-2 rounded-lg px-4 py-2 font-medium text-ink hover:bg-surface-2 print:hidden"
                        aria-expanded={showAllSales}
                        onClick={() => setShowAllSales((open) => !open)}
                      >
                        {showAllSales ? "See less" : `See all ${sortedSales.length} drinks`}
                        <IconChevronDown size={18} className={`transition-transform ${showAllSales ? "rotate-180" : ""}`} />
                      </button>
                    )}
                  </>
                )}
              </section>

              <section className="border-t border-line px-5 py-6 sm:px-6">
                <h3 className="mb-1 text-lg font-medium text-ink">Counts</h3>
                <p className="mb-4 text-sm text-muted">Every count saved in this period. Open one to see or change it.</p>
                <CountsList rows={report.closings} />
              </section>
            </>
          )}
        </article>
      ) : null}
    </div>
  );
}
