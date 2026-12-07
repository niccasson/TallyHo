import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { api } from "../api/client.ts";

type TransactionRow = {
  id: string;
  transactionDate: string;
  description: string;
  merchant: string | null;
  amount: string;
  direction: "debit" | "credit";
  category: { id: string; name: string } | null;
  account: { id: string; name: string };
  statement: { id: string; periodLabel: string };
};

type TransactionList = {
  transactions: TransactionRow[];
  count: number;
  page: number;
  pageSize: number;
  pageCount: number;
};

type AccountOption = { id: string; name: string };
type StatementOption = { id: string; periodLabel: string };
type CategoryOption = { id: string; name: string };

const inputClass = "control";

export function TransactionsPage() {
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState<TransactionRow[]>([]);
  const [meta, setMeta] = useState({ count: 0, page: 1, pageSize: 25, pageCount: 1 });
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [statements, setStatements] = useState<StatementOption[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState(params.get("search") ?? "");
  const [accountId, setAccountId] = useState(params.get("accountId") ?? "");
  const [statementId, setStatementId] = useState(params.get("statementId") ?? "");
  const [categoryId, setCategoryId] = useState(params.get("categoryId") ?? "");
  const [direction, setDirection] = useState(params.get("direction") ?? "");
  const [from, setFrom] = useState(params.get("from") ?? "");
  const [to, setTo] = useState(params.get("to") ?? "");

  useEffect(() => {
    let active = true;
    const query = new URLSearchParams(params);
    if (!query.has("pageSize")) {
      query.set("pageSize", "25");
    }
    Promise.all([
      api<TransactionList>(`/api/transactions?${query.toString()}`),
      api<{ accounts: AccountOption[] }>("/api/accounts"),
      api<{ statements: StatementOption[] }>("/api/statements"),
      api<{ categories: CategoryOption[] }>("/api/categories"),
    ])
      .then(([transactionData, accountData, statementData, categoryData]) => {
        if (!active) {
          return;
        }
        setRows(transactionData.transactions);
        setMeta({
          count: transactionData.count,
          page: transactionData.page,
          pageSize: transactionData.pageSize,
          pageCount: transactionData.pageCount,
        });
        setAccounts(accountData.accounts);
        setStatements(statementData.statements);
        setCategories(categoryData.categories);
      })
      .catch((caught: unknown) => {
        if (active) {
          setError(caught instanceof Error ? caught.message : "Could not load transactions.");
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
    if (statementId) next.set("statementId", statementId);
    if (categoryId) next.set("categoryId", categoryId);
    if (direction) next.set("direction", direction);
    if (from) next.set("from", from);
    if (to) next.set("to", to);
    const sort = params.get("sort");
    const order = params.get("order");
    if (sort) next.set("sort", sort);
    if (order) next.set("order", order);
    next.set("page", "1");
    next.set("pageSize", "25");
    setParams(next);
  }

  function sortLink(sort: "date" | "amount") {
    const next = new URLSearchParams(params);
    const current = params.get("sort") ?? "date";
    const order = params.get("order") ?? "desc";
    next.set("sort", sort);
    next.set("order", current === sort && order === "desc" ? "asc" : "desc");
    next.set("page", "1");
    next.set("pageSize", "25");
    return `/transactions?${next.toString()}`;
  }

  function pageLink(page: number) {
    const next = new URLSearchParams(params);
    next.set("page", String(page));
    next.set("pageSize", "25");
    return `/transactions?${next.toString()}`;
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <div className="mb-2 text-xs font-semibold text-primary">Your workspace</div>
        <h1 className="text-3xl font-semibold tracking-tight">Transactions</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Search the rows saved from your statements. Category and transfer changes stay on the row.
        </p>
      </div>

      <form className="card flex flex-wrap gap-3 p-5" onSubmit={onFilter}>
        <label className="label min-w-48 flex-1">
          Search
          <input className={inputClass} value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
        <label className="label">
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
        <label className="label">
          Statement
          <select className={inputClass} value={statementId} onChange={(event) => setStatementId(event.target.value)}>
            <option value="">All statements</option>
            {statements.map((statement) => (
              <option key={statement.id} value={statement.id}>
                {statement.periodLabel}
              </option>
            ))}
          </select>
        </label>
        <label className="label">
          Category
          <select className={inputClass} value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
            <option value="">All categories</option>
            <option value="uncategorized">Uncategorized</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </label>
        <label className="label">
          Direction
          <select className={inputClass} value={direction} onChange={(event) => setDirection(event.target.value)}>
            <option value="">Either</option>
            <option value="debit">Debit</option>
            <option value="credit">Credit</option>
          </select>
        </label>
        <label className="label">
          From
          <input className={inputClass} type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label className="label">
          To
          <input className={inputClass} type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </label>
        <div className="flex items-end gap-3 sm:col-span-2">
          <button className="primary-button self-end" type="submit">
            Apply
          </button>
          <button
            className="text-button self-end text-xs"
            type="button"
            onClick={() => {
              setSearch("");
              setAccountId("");
              setStatementId("");
              setCategoryId("");
              setDirection("");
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

      <section className="card overflow-hidden">
        <div className="p-5">
          <h2 className="font-semibold">All transactions</h2>
          <p className="mt-1 text-xs text-muted-foreground">A record of the details that add up.</p>
        </div>
      {rows.length === 0 ? <p className="p-12 text-center text-muted-foreground">No transactions yet.</p> : null}

      {rows.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>
                  <Link className="text-button" to={sortLink("date")}>
                    Date
                  </Link>
                </th>
                <th>Description</th>
                <th>Merchant</th>
                <th>Direction</th>
                <th>Category</th>
                <th>
                  <Link className="text-button" to={sortLink("amount")}>
                    Amount
                  </Link>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="text-muted-foreground">{row.transactionDate}</td>
                  <td>
                    <Link className="text-button" to={`/transactions/${row.id}`}>
                      {row.description}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      {row.account.name} · {row.statement.periodLabel}
                    </p>
                  </td>
                  <td>{row.merchant ?? "—"}</td>
                  <td className="capitalize">{row.direction}</td>
                  <td>{row.category?.name ?? "Uncategorized"}</td>
                  <td className="money font-semibold">{row.amount}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex items-center justify-between border-t border-border p-5 text-xs text-muted-foreground">
            <p>
              Page {meta.page} of {meta.pageCount}
            </p>
            <div className="flex gap-2">
              {meta.page > 1 ? (
                <Link className="secondary-button" to={pageLink(meta.page - 1)}>
                  Previous
                </Link>
              ) : null}
              {meta.page < meta.pageCount ? (
                <Link className="secondary-button" to={pageLink(meta.page + 1)}>
                  Next
                </Link>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
      </section>
    </div>
  );
}
