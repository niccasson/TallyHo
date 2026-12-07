import { useEffect, useState, type FormEvent } from "react";
import { ChevronDown, FileUp, SlidersHorizontal, X } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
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

export function DashboardPage() {
  const [params, setParams] = useSearchParams();
  const [report, setReport] = useState<SpendingReport | null>(null);
  const [statements, setStatements] = useState<StatementSummary[]>([]);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [search, setSearch] = useState(params.get("search") ?? "");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);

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

  const selectedCount = manual ? selected.size : 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="mb-2 text-xs font-semibold text-primary">Your overview</div>
          <h1 className="text-3xl font-semibold tracking-tight">Dashboard</h1>
          <p className="mt-2 text-sm text-muted-foreground">A little perspective on where your money goes.</p>
        </div>
        <Link className="primary-button" to="/statements/upload">
          <FileUp size={16} /> Upload statement
        </Link>
      </div>

      <section className="card flex flex-wrap items-center justify-between gap-4 p-3" aria-label="Dashboard filters">
        <div className="flex flex-wrap gap-1">
          {presets.map((item) => (
            <button
              key={item.id}
              className={`rounded-md px-3 py-2 text-xs font-semibold ${preset === item.id ? "bg-[#eaf1eb] text-primary" : "text-[#818b82] hover:bg-muted"}`}
              type="button"
              aria-pressed={preset === item.id}
              onClick={() => choosePreset(item.id)}
            >
              {item.label}
            </button>
          ))}
          {preset === "year" ? (
            <select
              aria-label="Year"
              className="control py-1"
              value={params.get("year") ?? ""}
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
          ) : null}
        </div>
        <div className="relative">
          <button className="secondary-button text-xs" type="button" aria-expanded={picker} onClick={() => setPicker((open) => !open)}>
            <SlidersHorizontal size={14} /> {selectedCount ? `${selectedCount} selected` : "All statements"} <ChevronDown size={14} />
          </button>
          {picker ? (
            <div className="card absolute right-0 z-20 mt-2 w-80 max-w-[85vw] p-4">
              <div className="mb-3 flex justify-between">
                <strong>Choose statements</strong>
                <button aria-label="Close statement picker" type="button" onClick={() => setPicker(false)}>
                  <X size={16} />
                </button>
              </div>
              <form onSubmit={onSearch}>
                <input
                  aria-label="Search statements"
                  placeholder="Search statements"
                  className="control mb-2 w-full"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </form>
              <select
                aria-label="Account"
                className="control mb-3 w-full"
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
              {statements.length === 0 ? (
                <p className="text-xs text-muted-foreground">No imported statements match.</p>
              ) : (
                <div className="max-h-64 overflow-auto">
                  {statements.map((statement) => (
                    <label key={statement.id} className="flex items-start gap-3 border-t border-border py-3">
                      <input type="checkbox" checked={selected.has(statement.id)} onChange={() => toggleStatement(statement.id)} />
                      <span>
                        <strong className="block text-xs">{statement.periodLabel}</strong>
                        <span className="text-xs text-muted-foreground">
                          {statement.accountName ?? "Account"} · {statement.originalFilename}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              )}
              <p className="mt-2 text-xs text-muted-foreground">Selected statements override the range.</p>
            </div>
          ) : null}
        </div>
      </section>

      {loading ? <p className="text-sm text-muted-foreground">Loading the report…</p> : null}
      {error ? (
        <p role="alert" className="text-sm">
          {error}
        </p>
      ) : null}
      {!loading && !error && report && report.statementCount === 0 ? (
        <div className="card flex min-h-72 flex-col items-center justify-center gap-3 p-8 text-center">
          <span className="rounded-full bg-muted p-4 text-primary">
            <FileUp size={22} />
          </span>
          <h2 className="text-lg font-semibold">Import a statement to see spending.</h2>
          <Link className="primary-button" to="/statements/upload">
            Upload a statement
          </Link>
        </div>
      ) : null}
      {!loading && !error && report && report.statementCount > 0 ? <ReportView report={report} /> : null}
    </div>
  );
}

function ReportView({ report }: { report: SpendingReport }) {
  const [categoryId, setCategoryId] = useState(report.categories[0]?.id ?? "");
  const span =
    report.periodStart && report.periodEnd ? `${report.periodStart} to ${report.periodEnd}` : "the selected statements";
  const largest = report.periods.find((period) => period.largest) ?? report.periods[0];
  const donut = report.chart.filter((item) => !item.miscellaneous && Number(item.amount) > 0);
  const donutTotal = donut.reduce((sum, item) => sum + Number(item.amount), 0);
  const selectedCategory = report.categories.find((category) => category.id === categoryId) ?? report.categories[0];
  const stack = report.statements.map((statement) => {
    const row: Record<string, string | number> = { label: statement.periodLabel };
    for (const category of report.categories) {
      row[category.name] = Number(category.byStatement[statement.id] ?? 0);
    }
    return row;
  });
  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-4xl text-xs leading-5 text-muted-foreground">{report.includedSummary}</p>
      <p className="text-sm text-muted-foreground">
        {report.accountName ?? "Spending"} · {report.statementCount} {report.statementCount === 1 ? "statement" : "statements"}, {span}.
      </p>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Spending summary">
        <Summary label="Net spending" value={money(report.summary.netSpending)} detail={`Across ${report.statementCount} statements`} />
        <Summary label="Average per statement" value={money(report.summary.averagePerStatement)} detail="For the selected period" />
        <Summary
          label="Largest statement"
          value={report.summary.largestStatement ? money(report.summary.largestStatement.amount) : "—"}
          detail={report.summary.largestStatement?.periodLabel ?? "—"}
        />
        <Summary
          label="Largest category"
          value={report.summary.largestCategory ? money(report.summary.largestCategory.amount) : "—"}
          detail={report.summary.largestCategory?.name ?? "—"}
          swatch={report.chart.find((item) => item.name === report.summary.largestCategory?.name)?.color}
        />
      </section>

      <div className="grid items-stretch gap-4 xl:grid-cols-[1.15fr_1fr]">
        <section className="card min-w-0 p-5 md:p-6">
          <div className="flex items-start justify-between">
            <div>
              <h2 className="text-base font-semibold">Spending over time</h2>
              <p className="mt-1 text-xs text-muted-foreground">Your net spending, statement by statement.</p>
            </div>
            <span className="rounded-md border border-border px-2.5 py-1 text-xs text-muted-foreground">CAD</span>
          </div>
          <div className="mt-5 h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={report.periods.map((period) => ({ ...period, netSpending: Number(period.netSpending) }))} margin={{ top: 10, right: 0, left: -20, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="#eef1ec" strokeDasharray="3 3" />
                <XAxis dataKey="periodLabel" angle={-20} textAnchor="end" height={50} interval={0} tickLine={false} axisLine={false} dy={8} />
                <YAxis tickLine={false} axisLine={false} tickFormatter={(value) => `$${value}`} />
                <Tooltip content={<ChartTip />} cursor={{ fill: "#f5f7f4" }} />
                <Bar dataKey="netSpending" name="Net spending" radius={[4, 4, 0, 0]} maxBarSize={38}>
                  {report.periods.map((period) => (
                    <Cell key={period.id} fill={period.largest ? "#3f6b4a" : "#cbdace"} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          {largest ? (
            <p className="mt-4 border-t border-border pt-4 text-xs text-muted-foreground">
              <strong className="font-semibold text-foreground">{largest.periodLabel}</strong> was the largest period at{" "}
              <strong className="font-semibold text-foreground">{money(largest.netSpending)}.</strong>
            </p>
          ) : null}
          {report.periodNote ? <p className="mt-2 text-xs text-muted-foreground">{report.periodNote}</p> : null}
        </section>

        <section className="card min-w-0 p-5 md:p-6">
          <h2 className="text-base font-semibold">Where the money went</h2>
          <p className="mt-1 text-xs text-muted-foreground">A closer look at your spending by category.</p>
          {donut.length === 0 ? (
            <p className="mt-6 text-sm text-muted-foreground">No categories in this selection.</p>
          ) : (
            <div className="mt-5 flex flex-col items-center gap-4 sm:flex-row">
              <div className="relative h-52 w-52 shrink-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={donut} dataKey="amount" nameKey="name" innerRadius={65} outerRadius={91} paddingAngle={2} stroke="none">
                      {donut.map((item) => (
                        <Cell key={item.name} fill={item.color ?? "#8a8175"} />
                      ))}
                    </Pie>
                    <Tooltip content={<ChartTip />} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-xs text-muted-foreground">Net spending</span>
                  <span className="money mt-1 text-xl font-semibold">{money(report.summary.netSpending)}</span>
                </div>
              </div>
              <div className="flex w-full flex-1 flex-col gap-3">
                {donut.map((item) => (
                  <div key={item.name}>
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <span className="flex items-center gap-2">
                        <span className="size-2 rounded-full" style={{ background: item.color ?? "#8a8175" }} />
                        {item.name}
                      </span>
                      <span className="money font-semibold">
                        {money(item.amount)}{" "}
                        <span className="ml-1 font-normal text-muted-foreground">
                          {donutTotal ? `${((Number(item.amount) / donutTotal) * 100).toFixed(1)}%` : ""}
                        </span>
                      </span>
                    </div>
                    <div className="mt-1.5 h-1 rounded-full bg-[#f0f2ef]">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${donutTotal ? (Number(item.amount) / donutTotal) * 100 : 0}%`, background: item.color ?? "#8a8175" }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[1.4fr_1fr]">
        <section className="card min-w-0 p-5 md:p-6">
          <h2 className="text-base font-semibold">Category by statement</h2>
          <p className="mt-1 text-xs text-muted-foreground">How your categories compare over time.</p>
          {stack.length > 0 && report.categories.length > 0 ? (
            <div className="mt-4 h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={stack} margin={{ top: 5, right: 0, left: -20, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="#eef1ec" strokeDasharray="3 3" />
                  <XAxis dataKey="label" angle={-20} textAnchor="end" height={50} interval={0} tickLine={false} axisLine={false} dy={7} />
                  <YAxis tickLine={false} axisLine={false} tickFormatter={(value) => `$${value}`} />
                  <Tooltip content={<ChartTip />} />
                  {report.categories.map((category) => (
                    <Bar key={category.id} dataKey={category.name} stackId="categories" fill={category.color ?? "#8a8175"} maxBarSize={38} />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : null}
          <div className="table-wrap mt-5">
            <table>
              <thead>
                <tr>
                  <th>Category</th>
                  {report.statements.map((statement) => (
                    <th key={statement.id}>{statement.periodLabel}</th>
                  ))}
                  <th>Total</th>
                  <th>Share</th>
                </tr>
              </thead>
              <tbody>
                {report.categories.map((category) => (
                  <tr key={category.id}>
                    <td>
                      <span className="mr-2 inline-block size-2 rounded-full" style={{ background: category.color ?? "#8a8175" }} />
                      {category.name}
                    </td>
                    {report.statements.map((statement) => (
                      <td className="money" key={statement.id}>
                        {category.byStatement[statement.id] ? money(category.byStatement[statement.id] ?? "") : "—"}
                      </td>
                    ))}
                    <td className="money font-semibold">{money(category.total)}</td>
                    <td>{share(category.share)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <div className="flex flex-col gap-4">
          <section className="card p-5 md:p-6">
            <div className="flex flex-wrap justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">Inside a category</h2>
                <p className="mt-1 text-xs text-muted-foreground">See what makes up each category.</p>
              </div>
              <select aria-label="Select category" className="control text-xs" value={selectedCategory?.id ?? ""} onChange={(event) => setCategoryId(event.target.value)}>
                {report.categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="mt-6 flex flex-col gap-5">
              {(selectedCategory?.subcategories ?? []).map((line) => {
                const max = Math.max(...(selectedCategory?.subcategories.map((item) => Math.abs(Number(item.amount))) ?? [1]), 1);
                return (
                  <div key={line.name}>
                    <div className="flex justify-between text-xs">
                      <span>{line.name}</span>
                      <strong className={`money ${line.amount.startsWith("-") ? "negative" : ""}`}>{money(line.amount)}</strong>
                    </div>
                    <div className="mt-2 h-2 rounded-full bg-[#f0f2ef]">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${(Math.abs(Number(line.amount)) / max) * 100}%`, background: selectedCategory?.color ?? "#3f6b4a" }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
            {selectedCategory && selectedCategory.notes.length > 0 ? (
              <ul className="mt-4 text-xs text-muted-foreground">
                {selectedCategory.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            ) : null}
          </section>

          {report.miscellaneous.length > 0 ? (
            <section className="card p-5 md:p-6">
              <h2 className="text-base font-semibold">Miscellaneous</h2>
              <p className="mt-1 text-xs text-muted-foreground">Small categories, kept separate from the chart.</p>
              {report.miscellaneous.map((line) => (
                <div key={line.name} className="mt-4 flex justify-between border-b border-border pb-3 text-xs last:border-0">
                  <span>
                    {line.name} <span className="text-muted-foreground">· {share(line.share)}</span>
                  </span>
                  <strong className={`money ${line.amount.startsWith("-") ? "negative" : ""}`}>{money(line.amount)}</strong>
                </div>
              ))}
            </section>
          ) : null}

          <section className="card p-5 md:p-6">
            <h2 className="text-base font-semibold">Close calls</h2>
            {report.closeCalls.length === 0 ? (
              <p className="mt-3 text-xs text-muted-foreground">No stored notes on this selection.</p>
            ) : (
              <ul className="mt-3 flex flex-col gap-2 text-xs leading-5 text-muted-foreground">
                {report.closeCalls.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function Summary({ label, value, detail, swatch }: { label: string; value: string; detail: string; swatch?: string | null }) {
  return (
    <div className="card p-5">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className={`money mt-4 text-[25px] font-semibold tracking-tight ${value.startsWith("−") || value.startsWith("-") ? "negative" : ""}`}>{value}</div>
      <div className="mt-1 text-xs text-muted-foreground">
        {swatch ? <span className="mr-1.5 inline-block size-2 rounded-full" style={{ background: swatch }} /> : null}
        {detail}
      </div>
    </div>
  );
}

function ChartTip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number; payload?: { periodLabel?: string; name?: string; label?: string } }>;
}) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload;
  const title = row?.periodLabel || row?.label || row?.name || payload[0]?.name;
  return (
    <div className="card px-3 py-2 text-xs">
      <div className="font-semibold">{title}</div>
      {payload.map((item) => (
        <div key={`${item.name}-${item.value}`} className="mt-1 flex gap-3">
          <span className="text-muted-foreground">{item.name}</span>
          <span className="money font-semibold">{money(String(item.value ?? 0))}</span>
        </div>
      ))}
    </div>
  );
}

function money(value: string) {
  if (value.startsWith("-")) return `−$${value.slice(1)}`;
  return `$${value}`;
}

function share(value: string | null) {
  if (!value) return "—";
  const percent = Number(value) * 100;
  return `${percent.toFixed(1)}%`;
}
