import { FileText, FileUp, Search } from "lucide-react";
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

const inputClass = "control";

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
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap justify-between gap-4">
        <div>
          <div className="mb-2 text-xs font-semibold text-primary">Your workspace</div>
          <h1 className="text-3xl font-semibold tracking-tight">Statements</h1>
          <p className="mt-2 text-sm text-muted-foreground">All your imported statements, in one place.</p>
        </div>
        <Link className="primary-button self-start" to="/statements/upload">
          <FileUp size={16} /> Upload a statement
        </Link>
      </div>

      <form className="card flex flex-wrap gap-3 p-5" onSubmit={onFilter}>
        <label className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute top-3 left-3 text-muted-foreground" size={15} />
          <input aria-label="Search" className={`${inputClass} w-full pl-9`} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search statements" />
        </label>
        <select aria-label="Account" className={inputClass} value={accountId} onChange={(event) => setAccountId(event.target.value)}>
          <option value="">All accounts</option>
          {accounts.map((account) => (
            <option key={account.id} value={account.id}>
              {account.name}
            </option>
          ))}
        </select>
        <input aria-label="Period end year" className={inputClass} inputMode="numeric" placeholder="Year" value={year} onChange={(event) => setYear(event.target.value)} />
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          From <input aria-label="From" className={inputClass} type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          To <input aria-label="To" className={inputClass} type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </label>
        <button className="primary-button" type="submit">
          Apply
        </button>
        <button
          className="text-button text-xs"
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
      </form>

      {error ? (
        <p className="text-sm" role="alert">
          {error}
        </p>
      ) : null}

      <section className="card overflow-hidden">
        <div className="flex justify-between p-5">
          <div>
            <h2 className="font-semibold">Statement history</h2>
            <p className="mt-1 text-xs text-muted-foreground">Your files and their import status.</p>
          </div>
          <span className="text-xs text-muted-foreground">{statements.length} statements</span>
        </div>
        {statements.length === 0 ? (
          <p className="p-12 text-center text-muted-foreground">No statements yet.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Statement</th>
                  <th>Account</th>
                  <th>Filename</th>
                  <th>Date range</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {statements.map((statement) => (
                  <tr key={statement.id}>
                    <td>
                      <Link className="text-button flex items-center gap-3" to={`/statements/${statement.id}`}>
                        <FileText size={17} className="text-primary" />
                        {statement.periodLabel}
                      </Link>
                    </td>
                    <td>{statement.accountName}</td>
                    <td className="text-muted-foreground">{statement.originalFilename}</td>
                    <td className="text-muted-foreground">
                      {statement.periodStart} to {statement.periodEnd}
                    </td>
                    <td>
                      <span
                        className={`rounded-full px-2.5 py-1 text-xs capitalize ${
                          statement.status === "imported"
                            ? "bg-[#edf3ed] text-primary"
                            : statement.status === "failed"
                              ? "bg-[#f8edec] text-[#a85754]"
                              : "bg-[#f5f2ea] text-[#8d7950]"
                        }`}
                      >
                        {statement.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
