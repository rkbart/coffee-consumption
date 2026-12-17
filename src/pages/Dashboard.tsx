import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import VariancePill from "../components/VariancePill";
import { api } from "../api";
import type { EndingReport, Overview } from "../types";
import {
  fmt,
  formatDate,
  isFlagged,
  reportRange,
  shiftLabel,
  shiftShort,
  todayISO,
  unitLabel,
} from "../lib";
import {
  IconArrowRight,
  IconCheck,
  IconCoffee,
  IconInventory,
  IconMilk,
  IconPlus,
  IconRecipes,
  IconReport,
} from "../components/Icons";

export default function Dashboard() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [report, setReport] = useState<EndingReport | null>(null);
  const [error, setError] = useState("");
  const monthRange = reportRange("month");

  useEffect(() => {
    api
      .overview()
      .then(setOverview)
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load overview"));
    api
      .report(monthRange.from, monthRange.to)
      .then(setReport)
      .catch(() => {
        /* the report card is supplementary; the dashboard still works without it */
      });
  }, [monthRange.from, monthRange.to]);

  const latest = overview?.latest;
  const coffeeLine = latest?.lines.find((line) => line.unit === "g");
  const milkLine = latest?.lines.find((line) => line.unit === "ml");
  const flagged = latest?.lines.filter(isFlagged) ?? [];
  const cupsSold = latest?.sales.reduce((sum, sale) => sum + sale.quantity, 0) ?? 0;
  const topSellers = [...(report?.sales ?? [])].sort((a, b) => b.quantity - a.quantity).slice(0, 5);
  const topQty = topSellers[0]?.quantity || 1;

  return (
    <>
      <PageHeader
        eyebrow={formatDate(todayISO(), "long")}
        title="Overview"
        description="How your last closing count compared with what the recipes expected."
        actions={
          <Link className="bg-primary text-white px-5 py-2.5 rounded-lg font-medium hover:bg-primary-active active:bg-primary-active transition-colors" to="/inventory">
            <IconPlus size={18} /> Start today's count
          </Link>
        }
      />

      {error && (
        <div className="mb-4 rounded-lg bg-red-soft p-4 text-red">{error}</div>
      )}

      {!overview ? (
        <div className="h-64 rounded-lg border border-line bg-surface" />
      ) : !latest ? (
        <div className="flex flex-col items-center rounded-lg border border-line bg-surface px-6 py-12 text-center">
          <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-lg bg-accent-soft text-accent-dark">
            <IconInventory size={24} />
          </span>
          <h2 className="text-xl font-medium text-ink">Nothing counted yet</h2>
          <p className="mt-1 max-w-sm text-muted">
            Add your drinks and their recipes, then save your first closing count to compare
            expected and actual usage.
          </p>
          <div className="mt-5 flex flex-col gap-2 sm:flex-row">
            <Link className="bg-primary text-white px-5 py-2.5 rounded-lg font-medium hover:bg-primary-active active:bg-primary-active transition-colors" to="/recipes">
              <IconRecipes size={18} /> Set up recipes
            </Link>
            <Link className="rounded-lg border border-line-strong bg-surface px-5 py-2.5 font-medium text-ink hover:bg-surface-2 transition-colors" to="/inventory">
              Go to the count sheet
            </Link>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {/* Status banner: the one thing to know after opening the app */}
          <section
            className="flex flex-col gap-4 rounded-lg bg-primary p-4 text-white sm:flex-row sm:items-center sm:justify-between sm:p-8"
          >
            <div className="flex items-start gap-4">
              <span
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-white sm:h-12 sm:w-12 ${
                  flagged.length ? "bg-red" : "bg-green"
                }`}
              >
                {flagged.length ? <IconInventory size={24} /> : <IconCheck size={24} />}
              </span>
              <div>
                <h2 className="text-xl font-normal text-white sm:text-2xl">
                  {flagged.length
                    ? `${flagged.length} ${flagged.length === 1 ? "item needs" : "items need"} a look`
                    : "Last closing was balanced"}
                </h2>
                <p className="mt-1 text-white/80">
                  {formatDate(latest.date, "long")}, {shiftLabel(latest.shift)}
                  {latest.prepared_by ? `, counted by ${latest.prepared_by}` : ""}
                </p>
                {flagged.length > 0 && (
                  <p className="mt-1 text-white/80">{flagged.map((line) => line.ingredient_name).join(", ")}</p>
                )}
              </div>
            </div>
            <Link
              className="shrink-0 rounded-lg bg-surface px-6 py-3 font-medium text-ink hover:bg-surface-2 active:bg-line transition-colors"
              to={`/history/${latest.id}`}
            >
              {flagged.length ? "Review closing" : "Open closing"} <IconArrowRight size={18} />
            </Link>
          </section>

          {/* Key numbers as flat color blocks */}
          <section className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4" aria-label="Latest closing totals">
            <StatBlock tone="border border-line bg-surface text-ink-soft" icon={<IconCoffee size={22} />} label="Coffee used"
              value={fmt(coffeeLine?.actual_usage ?? 0)} unit="g"
              detail={`Recipes expected ${fmt(coffeeLine?.theoretical_usage ?? 0)} g`} />
            <StatBlock tone="border border-line bg-surface text-ink-soft" icon={<IconMilk size={22} />} label="Milk used"
              value={fmt(milkLine?.actual_usage ?? 0)} unit="ml"
              detail={`Recipes expected ${fmt(milkLine?.theoretical_usage ?? 0)} ml`} />
            <StatBlock tone="border border-line bg-surface text-ink-soft" icon={<IconRecipes size={22} />} label="Drinks sold"
              value={fmt(cupsSold)} unit="cups"
              detail={`${latest.sales.length} different drinks`} />
            <StatBlock tone="border border-line bg-surface text-ink-soft" icon={<IconReport size={22} />} label="This month"
              value={report ? fmt(report.closing_count) : "—"} unit="closings"
              detail={report ? `${fmt(report.total_cups)} cups sold so far` : "Loading…"} />
          </section>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-5">
            {/* Ingredient by ingredient, as readable rows instead of a wide table */}
            <section className="rounded-lg border border-line bg-surface p-4 sm:p-6 xl:col-span-3">
              <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-xl font-medium text-ink">Where the stock went</h2>
                <span className="text-sm text-muted">Last closing</span>
              </div>
              <ul className="m-0 list-none divide-y divide-line p-0">
                {latest.lines.map((line) => (
                  <li key={line.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3">
                    <div>
                      <p className="font-medium text-ink">{line.ingredient_name}</p>
                      <p className="text-sm text-muted [font-variant-numeric:tabular-nums]">
                        Used {fmt(line.actual_usage)} {unitLabel(line.unit)}, expected {fmt(line.theoretical_usage)} {unitLabel(line.unit)}
                      </p>
                    </div>
                    <VariancePill variance={line.variance} theoretical={line.theoretical_usage} unit={line.unit} />
                  </li>
                ))}
              </ul>
            </section>

            <div className="flex flex-col gap-5 xl:col-span-2">
              <section className="rounded-lg border border-line bg-surface p-4 sm:p-6">
                <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-xl font-medium text-ink">Best sellers this month</h2>
                  <Link className="text-accent font-medium hover:underline" to={`/report?from=${monthRange.from}&to=${monthRange.to}&period=month`}>
                    Full report
                  </Link>
                </div>
                {topSellers.length === 0 ? (
                  <p className="text-muted">No drinks sold this month yet.</p>
                ) : (
                  <ul className="m-0 flex list-none flex-col gap-3 p-0">
                    {topSellers.map((sale) => (
                      <li key={`${sale.product_name}-${sale.size_label}`}>
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="text-ink">
                            {sale.product_name} <span className="text-sm text-muted">{sale.size_label}</span>
                          </span>
                          <span className="font-medium text-ink [font-variant-numeric:tabular-nums]">{fmt(sale.quantity)}</span>
                        </div>
                        <div className="mt-1 h-2 rounded-sm bg-surface-2">
                          <div className="h-2 rounded-sm bg-accent" style={{ width: `${(sale.quantity / topQty) * 100}%` }} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="rounded-lg border border-line bg-surface p-4 sm:p-6">
                <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-xl font-medium text-ink">Recent closings</h2>
                  <Link className="text-accent font-medium hover:underline" to="/history">See all</Link>
                </div>
                <ul className="m-0 list-none divide-y divide-line p-0">
                  {overview.closings.slice(0, 5).map((closing) => (
                    <li key={closing.id}>
                      <Link
                        to={`/history/${closing.id}`}
                        className="flex items-center justify-between gap-3 py-3 text-ink no-underline hover:text-accent"
                      >
                        <span>
                          <span className="block font-medium">{formatDate(closing.date)}</span>
                          <span className="block text-sm text-muted">
                            {shiftShort(closing.shift)}
                            {closing.prepared_by ? `, ${closing.prepared_by}` : ""}
                          </span>
                        </span>
                        <span
                          className={`shrink-0 rounded-sm px-2 py-0.5 text-sm font-medium ${
                            closing.flagged_count ? "bg-red-soft text-red" : "bg-green-soft text-green"
                          }`}
                        >
                          {closing.flagged_count ? `${closing.flagged_count} to review` : "Balanced"}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function StatBlock({ tone, icon, label, value, unit, detail }: {
  tone: string;
  icon: ReactNode;
  label: string;
  value: string;
  unit: string;
  detail: string;
}) {
  return (
    <article className={`rounded-lg p-4 sm:p-5 ${tone}`}>
      <div className="flex items-center gap-2 text-sm font-medium sm:text-base">
        {icon}
        <span>{label}</span>
      </div>
      <p className="mt-3 text-2xl font-normal leading-none text-ink [font-variant-numeric:tabular-nums] sm:text-4xl">
        {value} <span className="text-sm font-normal text-ink-soft sm:text-lg">{unit}</span>
      </p>
      <p className="mt-2 text-xs text-ink-soft sm:text-sm">{detail}</p>
    </article>
  );
}
