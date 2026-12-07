import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";
import { api } from "../api/client.ts";

type ReportStatement = {
  id: string;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  accountName: string;
  originalFilename: string;
};

type ReportCategory = {
  id: string;
  name: string;
  color: string | null;
  total: string;
  share: string | null;
  byStatement: Record<string, string | null>;
  subcategories: Array<{ name: string; amount: string; share: string | null }>;
  notes: string[];
};

type SpendingReport = {
  accountName: string | null;
  statementCount: number;
  periodStart: string | null;
  periodEnd: string | null;
  includedSummary: string;
  years: number[];
  statements: ReportStatement[];
  summary: {
    netSpending: string;
    averagePerStatement: string;
    largestStatement: { periodLabel: string; amount: string } | null;
    largestCategory: { name: string; amount: string } | null;
  };
  periods: Array<{
    id: string;
    periodLabel: string;
    periodStart: string;
    periodEnd: string;
    netSpending: string;
    largest: boolean;
  }>;
  periodNote: string;
  categories: ReportCategory[];
  chart: Array<{ name: string; amount: string; color: string | null; miscellaneous: boolean }>;
  miscellaneous: Array<{ name: string; amount: string; share: string | null }>;
  closeCalls: string[];
};

type StatementSummary = {
  id: string;
  accountName: string | null;
  originalFilename: string;
  periodLabel: string;
  status: "processing" | "imported" | "failed";
};

type AccountOption = { id: string; name: string };

const presets = [
  { id: "last_3_months", label: "Last 3 months" },
  { id: "last_6_months", label: "Last 6 months" },
  { id: "ytd", label: "Year to date" },
  { id: "all_time", label: "All time" },
  { id: "year", label: "Year" },
] as const;

const inputClass = "mt-2 w-full border border-line bg-white/70 px-3 py-2";

export function DashboardPage() {
  const [params, setParams] = useSearchParams();
  const [report, setReport] = useState<SpendingReport | null>(null);
  const [statements, setStatements] = useState<StatementSummary[]>([]);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [search, setSearch] = useState(params.get("search") ?? "");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const manual = params.has("statementIds");
  const preset = manual ? null : (params.get("preset") ?? "last_6_months");

  useEffect(() => {
    let active = true;
    setLoading(true);
    const picker = new URLSearchParams();
    for (const key of ["search", "accountId", "year"] as const) {
      const value = params.get(key);
      if (value) picker.set(key, value);
    }
    const reportQuery = new URLSearchParams();
    if (manual) {
      reportQuery.set("statementIds", params.get("statementIds") ?? "");
    } else {
      reportQuery.set("preset", preset ?? "last_6_months");
      if (preset === "year" && params.get("year")) reportQuery.set("year", params.get("year") ?? "");
    }
    const accountId = params.get("accountId");
    if (accountId && !manual) reportQuery.set("accountId", accountId);

    Promise.all([
      api<{ report: SpendingReport }>(`/api/analytics/report?${reportQuery.toString()}`),
      api<{ statements: StatementSummary[] }>(`/api/statements${picker.size ? `?${picker.toString()}` : ""}`),
      api<{ accounts: AccountOption[] }>("/api/accounts"),
    ])
      .then(([reportData, statementData, accountData]) => {
        if (!active) return;
        setReport(reportData.report);
        setStatements(statementData.statements.filter((statement) => statement.status === "imported"));
        setAccounts(accountData.accounts);
        setError(null);
      })
      .catch((caught: unknown) => {
        if (!active) return;
        setError(caught instanceof Error ? caught.message : "The report could not be loaded.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [params, manual, preset]);

  function update(change: (next: URLSearchParams) => void) {
    const next = new URLSearchParams(params);
    change(next);
    setParams(next);
  }

  function choosePreset(id: string) {
    if (id === "year" && !params.get("year") && !report?.years[0]) return;
    update((next) => {
      next.delete("statementIds");
      next.set("preset", id);
      if (id !== "year") next.delete("year");
      if (id === "year" && !next.get("year") && report?.years[0]) next.set("year", String(report.years[0]));
    });
  }

  function onSearch(event: FormEvent) {
    event.preventDefault();
    update((next) => {
      if (search.trim()) next.set("search", search.trim());
      else next.delete("search");
    });
  }

  const selected = new Set(
    manual
      ? (params.get("statementIds") ?? "").split(",").filter((id) => id.length > 0)
      : (report?.statements.map((statement) => statement.id) ?? []),
  );

  function toggleStatement(id: string) {
    const current = new Set(selected);
    if (current.has(id)) current.delete(id);
    else current.add(id);
    update((next) => {
      next.delete("preset");
      next.set("statementIds", [...current].join(","));
    });
  }

  return (
    <section className="pt-8">
      <h1 className="font-serif text-4xl text-ink">Spending</h1>
      <p className="mt-3 max-w-2xl text-ink/80">
        Choose a time range, or pick the statements yourself. The figures come from saved transactions.
      </p>

      <div className="mt-6 flex flex-wrap gap-2">
        {presets.map((item) => (
          <button
            key={item.id}
            className={preset === item.id ? "bg-ink px-3 py-2 text-paper" : "border border-line px-3 py-2"}
            type="button"
            aria-pressed={preset === item.id}
            onClick={() => choosePreset(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <form className="mt-4 grid gap-4 border border-line bg-white/40 p-4 sm:grid-cols-3" onSubmit={onSearch}>
        <label className="block text-sm">
          Search statements
          <input className={inputClass} value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
        <label className="block text-sm">
          Account
          <select
            className={inputClass}
            value={params.get("accountId") ?? ""}
            onChange={(event) =>
              update((next) => {
                next.delete("statementIds");
                if (event.target.value) next.set("accountId", event.target.value);
                else next.delete("accountId");
                if (!next.get("preset")) next.set("preset", "last_6_months");
              })
            }
          >
            <option value="">All accounts</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          Year
          <select
            className={inputClass}
            value={preset === "year" ? (params.get("year") ?? "") : ""}
            onChange={(event) => {
              if (!event.target.value) return;
              update((next) => {
                next.delete("statementIds");
                next.set("preset", "year");
                next.set("year", event.target.value);
              });
            }}
          >
            <option value="">Choose a year</option>
            {(report?.years ?? []).map((year) => (
              <option key={year} value={year}>
                {year}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-end">
          <button className="bg-ink px-4 py-2 text-paper" type="submit">
            Search
          </button>
        </div>
      </form>

      <fieldset className="mt-4 border border-line p-4">
        <legend className="px-2 text-sm">Statements</legend>
        {statements.length === 0 ? (
          <p className="text-sm text-ink/70">No imported statements match.</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {statements.map((statement) => (
              <li key={statement.id}>
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={selected.has(statement.id)}
                    onChange={() => toggleStatement(statement.id)}
                  />
                  <span>
                    {statement.periodLabel}
                    <span className="block text-ink/60">
                      {statement.accountName ?? "Account"} · {statement.originalFilename}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      {loading ? <p className="mt-8 text-ink/70">Loading the report…</p> : null}
      {error ? (
        <p className="mt-8" role="alert">
          {error}
        </p>
      ) : null}
      {!loading && !error && report && report.statementCount === 0 ? (
        <p className="mt-8 text-ink/80">Import a statement to see spending.</p>
      ) : null}
      {!loading && !error && report && report.statementCount > 0 ? <ReportView report={report} /> : null}
    </section>
  );
}

function ReportView({ report }: { report: SpendingReport }) {
  const span =
    report.periodStart && report.periodEnd ? `${report.periodStart} to ${report.periodEnd}` : "the selected statements";
  return (
    <div className="mt-8 space-y-10">
      <header>
        <h2 className="font-serif text-3xl text-ink">{report.accountName ?? "Spending"}</h2>
        <p className="mt-2 text-ink/80">
          {report.statementCount} {report.statementCount === 1 ? "statement" : "statements"}, {span}.
        </p>
        <p className="mt-2 max-w-2xl text-ink/80">{report.includedSummary}</p>
      </header>

      <dl className="grid gap-4 sm:grid-cols-4">
        <Summary label="Net spending" value={money(report.summary.netSpending)} />
        <Summary label="Average per statement" value={money(report.summary.averagePerStatement)} />
        <Summary
          label="Largest statement"
          value={
            report.summary.largestStatement
              ? `${report.summary.largestStatement.periodLabel} ${money(report.summary.largestStatement.amount)}`
              : "—"
          }
        />
        <Summary
          label="Largest category"
          value={
            report.summary.largestCategory
              ? `${report.summary.largestCategory.name} ${money(report.summary.largestCategory.amount)}`
              : "—"
          }
        />
      </dl>

      <section>
        <h2 className="font-serif text-2xl text-ink">Spending by statement</h2>
        <Bars
          items={report.periods.map((period) => ({
            name: period.periodLabel,
            amount: period.netSpending,
            color: period.largest ? "#8d5a32" : "#c4b39a",
            caption: `${period.periodStart} to ${period.periodEnd}`,
          }))}
        />
        {report.periodNote ? <p className="mt-3 max-w-2xl text-sm text-ink/80">{report.periodNote}</p> : null}
      </section>

      <section>
        <h2 className="font-serif text-2xl text-ink">Where the money went</h2>
        <Bars
          items={report.chart.map((bar) => ({
            name: bar.name,
            amount: bar.amount,
            color: bar.color ?? "#8a8175",
          }))}
          round
        />
      </section>

      <section className="overflow-x-auto">
        <h2 className="font-serif text-2xl text-ink">By statement</h2>
        <table className="mt-4 w-full min-w-[36rem] border-collapse text-sm">
          <thead>
            <tr className="border-b border-line text-left">
              <th className="py-2 pr-3 font-medium">Category</th>
              {report.statements.map((statement) => (
                <th key={statement.id} className="py-2 pr-3 font-medium">
                  {statement.periodLabel}
                </th>
              ))}
              <th className="py-2 pr-3 font-medium">Total</th>
              <th className="py-2 font-medium">Share</th>
            </tr>
          </thead>
          <tbody>
            {report.categories.map((category) => (
              <tr key={category.id} className="border-b border-line/70">
                <td className="py-2 pr-3">{category.name}</td>
                {report.statements.map((statement) => (
                  <td key={statement.id} className="py-2 pr-3">
                    {category.byStatement[statement.id] ? money(category.byStatement[statement.id] ?? "") : "—"}
                  </td>
                ))}
                <td className="py-2 pr-3">{money(category.total)}</td>
                <td className="py-2">{share(category.share)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="space-y-6">
        <h2 className="font-serif text-2xl text-ink">Inside the categories</h2>
        {report.categories.map((category) => (
          <div key={category.id}>
            <h3 className="font-medium text-ink">{category.name}</h3>
            <table className="mt-2 w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left">
                  <th className="py-2 pr-3 font-medium">Subcategory</th>
                  <th className="py-2 pr-3 font-medium">Amount</th>
                  <th className="py-2 font-medium">Share</th>
                </tr>
              </thead>
              <tbody>
                {category.subcategories.map((line) => (
                  <tr key={line.name} className="border-b border-line/70">
                    <td className="py-2 pr-3">{line.name}</td>
                    <td className="py-2 pr-3">{money(line.amount)}</td>
                    <td className="py-2">{share(line.share)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {category.notes.length > 0 ? (
              <ul className="mt-2 list-disc pl-5 text-sm text-ink/80">
                {category.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ))}
      </section>

      {report.miscellaneous.length > 0 ? (
        <section>
          <h2 className="font-serif text-2xl text-ink">Miscellaneous</h2>
          <table className="mt-4 w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                <th className="py-2 pr-3 font-medium">Category</th>
                <th className="py-2 pr-3 font-medium">Amount</th>
                <th className="py-2 font-medium">Share</th>
              </tr>
            </thead>
            <tbody>
              {report.miscellaneous.map((line) => (
                <tr key={line.name} className="border-b border-line/70">
                  <td className="py-2 pr-3">{line.name}</td>
                  <td className="py-2 pr-3">{money(line.amount)}</td>
                  <td className="py-2">{share(line.share)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      <section>
        <h2 className="font-serif text-2xl text-ink">How close calls were sorted</h2>
        {report.closeCalls.length === 0 ? (
          <p className="mt-3 text-sm text-ink/70">No stored notes on this selection.</p>
        ) : (
          <ul className="mt-3 list-disc pl-5 text-sm text-ink/80">
            {report.closeCalls.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-line bg-white/40 p-4">
      <dt className="text-sm text-ink/70">{label}</dt>
      <dd className="mt-2 font-serif text-2xl text-ink">{value}</dd>
    </div>
  );
}

function Bars({
  items,
  round = false,
}: {
  items: Array<{ name: string; amount: string; color: string; caption?: string }>;
  round?: boolean;
}) {
  const max = Math.max(...items.map((item) => Math.abs(Number(item.amount))), 1);
  return (
    <ul className="mt-4 space-y-3">
      {items.map((item) => (
        <li key={`${item.name}-${item.caption ?? ""}`}>
          <div className="flex justify-between gap-4 text-sm">
            <span>{item.name}</span>
            <span>{round ? nearestDollar(item.amount) : money(item.amount)}</span>
          </div>
          <div className="mt-1 h-3 bg-line/50">
            <div
              className="h-3"
              style={{ width: `${(Math.abs(Number(item.amount)) / max) * 100}%`, backgroundColor: item.color }}
            />
          </div>
          {item.caption ? <p className="mt-1 text-xs text-ink/60">{item.caption}</p> : null}
        </li>
      ))}
    </ul>
  );
}

function money(value: string) {
  if (value.startsWith("-")) return `-$${value.slice(1)}`;
  return `$${value}`;
}

function nearestDollar(value: string) {
  const negative = value.startsWith("-");
  const rounded = Math.round(Math.abs(Number(value)));
  return `${negative && rounded !== 0 ? "-" : ""}$${rounded}`;
}

function share(value: string | null) {
  if (!value) return "—";
  const percent = Number(value) * 100;
  return `${percent.toFixed(1)}%`;
}
