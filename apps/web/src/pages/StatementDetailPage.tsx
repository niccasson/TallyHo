import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router";
import { api } from "../api/client.ts";

type RowError = {
  row: number | null;
  field: string;
  message: string;
};

type StatementDetail = {
  id: string;
  accountName: string | null;
  originalFilename: string;
  periodStart: string;
  periodEnd: string;
  periodLabel: string;
  status: "processing" | "imported" | "failed";
  progressPercent: number;
  progressStage: string;
  errorMessage: string | null;
  errorDetails: RowError[];
};

type StoredTransaction = {
  id: string;
  transactionDate: string;
  postedDate: string | null;
  description: string;
  amount: string;
  currency: string;
  direction: "debit" | "credit";
  notes: string | null;
  categoryName: string | null;
  categorizationNote: string | null;
};

type Progress = {
  status: StatementDetail["status"];
  progressPercent: number;
  progressStage: string;
  errorMessage: string | null;
  errorDetails: RowError[];
};

const stageLabels: Record<string, string> = {
  received: "Received",
  parsing: "Parsing",
  normalizing: "Normalizing",
  categorizing: "Categorizing",
  saving: "Saving",
  complete: "Complete",
  failed: "Failed",
};

export function StatementDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [statement, setStatement] = useState<StatementDetail | null>(null);
  const [transactions, setTransactions] = useState<StoredTransaction[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const data = await api<{ statement: StatementDetail; transactions: StoredTransaction[] }>(
      `/api/statements/${id}`,
    );
    setStatement(data.statement);
    setTransactions(data.transactions);
  }

  useEffect(() => {
    let active = true;
    load()
      .catch((caught: unknown) => {
        if (active) {
          setError(caught instanceof Error ? caught.message : "Could not load this statement.");
        }
      });
    return () => {
      active = false;
    };
  }, [id]);

  useEffect(() => {
    if (!statement || statement.status !== "processing") {
      return;
    }
    const timer = window.setInterval(() => {
      void api<{ progress: Progress }>(`/api/statements/${id}/progress`)
        .then((data) => {
          setStatement((current) => (current ? { ...current, ...data.progress } : current));
          if (data.progress.status !== "processing") {
            return load();
          }
          return undefined;
        })
        .catch((caught: unknown) => {
          setError(caught instanceof Error ? caught.message : "Could not refresh progress.");
        });
    }, 400);
    return () => window.clearInterval(timer);
  }, [id, statement?.status]);

  async function reprocess() {
    if (!statement || !window.confirm(`Categorize ${statement.periodLabel} again? This replaces the stored categories.`)) {
      return;
    }
    setError(null);
    try {
      await api(`/api/statements/${id}/reprocess`, { method: "POST" });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The statement could not be categorized again.");
    }
  }

  async function retry() {
    setError(null);
    try {
      await api(`/api/statements/${id}/retry`, { method: "POST" });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The import could not be retried.");
    }
  }

  async function remove() {
    if (!statement || !window.confirm(`Delete ${statement.periodLabel}? This removes its transactions.`)) {
      return;
    }
    setError(null);
    try {
      await api(`/api/statements/${id}`, { method: "DELETE" });
      navigate("/statements");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The statement could not be deleted.");
    }
  }

  if (!statement) {
    return <p className="text-sm text-muted-foreground">{error ?? "Loading the statement…"}</p>;
  }

  const percent = statement.status === "imported" ? 100 : statement.progressPercent;
  const stage = statement.status === "imported" ? "complete" : statement.progressStage;

  return (
    <div className="flex flex-col gap-6">
      <Link className="text-button flex items-center gap-2 self-start text-xs" to="/statements">
        <ArrowLeft size={15} /> All statements
      </Link>
      <div className="flex flex-wrap justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-primary">{statement.accountName}</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">{statement.periodLabel}</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {statement.originalFilename} · {statement.periodStart} to {statement.periodEnd}
          </p>
        </div>
        <div className="flex gap-3">
          {statement.status === "imported" ? (
            <button className="secondary-button" type="button" onClick={() => void reprocess()}>
              Categorize again
            </button>
          ) : null}
          {statement.status !== "processing" ? (
            <button className="text-xs negative" type="button" onClick={() => void remove()}>
              Delete
            </button>
          ) : null}
        </div>
      </div>

      <ProgressBar percent={percent} label={stageLabels[stage] ?? stage} />

      {statement.status === "imported" && statement.errorMessage ? (
        <p className="mt-4 text-sm" role="alert">
          {statement.errorMessage}
        </p>
      ) : null}

      {statement.status === "failed" ? (
        <div className="card p-5">
          <p role="alert">{statement.errorMessage}</p>
          {statement.errorDetails.length > 0 ? (
            <ul className="mt-3 list-disc pl-5 text-sm">
              {statement.errorDetails.map((item, index) => (
                <li key={`${item.row}-${item.field}-${index}`}>
                  {item.row ? `Row ${item.row}, ${item.field}: ` : ""}
                  {item.message}
                </li>
              ))}
            </ul>
          ) : null}
          <button className="secondary-button mt-4" type="button" onClick={() => void retry()}>
            Retry import
          </button>
        </div>
      ) : null}

      {error ? (
        <p className="mt-4 text-sm" role="alert">
          {error}
        </p>
      ) : null}

      {transactions.length > 0 ? (
        <ul className="card divide-y divide-border">
          {transactions.map((transaction) => (
            <li key={transaction.id} className="px-5 py-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-semibold">{transaction.description}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {transaction.transactionDate}
                    {transaction.postedDate ? ` · posted ${transaction.postedDate}` : ""} · {transaction.direction} ·{" "}
                    {transaction.currency}
                    {transaction.categoryName ? ` · ${transaction.categoryName}` : ""}
                    {transaction.notes ? ` · ${transaction.notes}` : ""}
                    {transaction.categorizationNote ? ` · ${transaction.categorizationNote}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-4">
                  <p className="money text-lg font-semibold">{transaction.amount}</p>
                  <Link className="text-button text-xs" to={`/transactions/${transaction.id}`}>
                    Edit
                  </Link>
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function ProgressBar({ percent, label }: { percent: number; label: string }) {
  return (
    <section className="card p-5">
      <div className="flex justify-between text-sm">
        <span className="font-semibold">{label}</span>
        <span className="money font-semibold">{percent}%</span>
      </div>
      <div
        className="mt-3 h-2 rounded-full bg-muted"
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
      </div>
    </section>
  );
}
