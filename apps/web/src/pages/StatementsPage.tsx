import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { api } from "../api/client.ts";

type StatementSummary = {
  id: string;
  accountName: string | null;
  originalFilename: string;
  periodStart: string;
  periodEnd: string;
  periodLabel: string;
  status: "processing" | "imported" | "failed";
};

type AccountOption = {
  id: string;
  name: string;
};

const inputClass = "mt-2 w-full border border-line bg-white/70 px-3 py-2";

export function StatementsPage() {
  const [params, setParams] = useSearchParams();
  const [statements, setStatements] = useState<StatementSummary[]>([]);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState(params.get("search") ?? "");
  const [accountId, setAccountId] = useState(params.get("accountId") ?? "");
  const [year, setYear] = useState(params.get("year") ?? "");
  const [from, setFrom] = useState(params.get("from") ?? "");
  const [to, setTo] = useState(params.get("to") ?? "");

  useEffect(() => {
    let active = true;
    const query = params.toString();
    Promise.all([
      api<{ statements: StatementSummary[] }>(`/api/statements${query ? `?${query}` : ""}`),
      api<{ accounts: AccountOption[] }>("/api/accounts"),
    ])
      .then(([statementData, accountData]) => {
        if (active) {
          setStatements(statementData.statements);
          setAccounts(accountData.accounts);
        }
      })
      .catch((caught: unknown) => {
        if (active) {
          setError(caught instanceof Error ? caught.message : "Could not load statements.");
        }
      });
    return () => {
      active = false;
    };
  }, [params]);

  function onFilter(event: FormEvent) {
    event.preventDefault();
    const next = new URLSearchParams();
    if (search.trim()) next.set("search", search.trim());
    if (accountId) next.set("accountId", accountId);
    if (year.trim()) next.set("year", year.trim());
    if (from) next.set("from", from);
    if (to) next.set("to", to);
    setParams(next);
  }

  return (
    <section className="pt-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-4xl text-ink">Statements</h1>
          <p className="mt-3 max-w-xl text-ink/80">
            Upload one or more statement PDFs, then open each one to review the stored transactions.
          </p>
        </div>
        <Link className="bg-ink px-4 py-2 text-paper" to="/statements/upload">
          Upload a statement
        </Link>
      </div>

      <form className="mt-8 grid gap-4 border border-line bg-white/40 p-4 sm:grid-cols-3" onSubmit={onFilter}>
        <label className="block text-sm">
          Search
          <input className={inputClass} value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
        <label className="block text-sm">
          Account
          <select className={inputClass} value={accountId} onChange={(event) => setAccountId(event.target.value)}>
            <option value="">All accounts</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          Period end year
          <input className={inputClass} inputMode="numeric" value={year} onChange={(event) => setYear(event.target.value)} />
        </label>
        <label className="block text-sm">
          From
          <input className={inputClass} type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label className="block text-sm">
          To
          <input className={inputClass} type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </label>
        <div className="flex items-end gap-3">
          <button className="bg-ink px-4 py-2 text-paper" type="submit">
            Apply
          </button>
          <button
            className="underline"
            type="button"
            onClick={() => {
              setSearch("");
              setAccountId("");
              setYear("");
              setFrom("");
              setTo("");
              setParams(new URLSearchParams());
            }}
          >
            Clear
          </button>
        </div>
      </form>

      {error ? (
        <p className="mt-4 text-sm" role="alert">
          {error}
        </p>
      ) : null}

      {statements.length === 0 ? <p className="mt-8 text-ink/70">No statements yet.</p> : null}

      <ul className="mt-6 divide-y divide-line border-t border-line">
        {statements.map((statement) => (
          <li key={statement.id} className="flex flex-wrap items-start justify-between gap-3 py-4">
            <div>
              <Link className="font-serif text-2xl text-ink underline" to={`/statements/${statement.id}`}>
                {statement.periodLabel}
              </Link>
              <p className="mt-1 text-sm text-ink/70">
                {statement.accountName} · {statement.originalFilename} · {statement.periodStart} to{" "}
                {statement.periodEnd}
              </p>
            </div>
            <p className="text-sm uppercase tracking-[0.14em] text-bronze">{statement.status}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
