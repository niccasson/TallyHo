import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api } from "../api/client.ts";

type CategoryOption = { id: string; name: string };

type TransactionDetail = {
  id: string;
  transactionDate: string;
  postedDate: string | null;
  description: string;
  importedDescription: string | null;
  merchant: string | null;
  amount: string;
  currency: string;
  direction: "debit" | "credit";
  notes: string | null;
  isTransfer: boolean;
  includeInSpending: boolean;
  categorySource: "model" | "manual" | null;
  subcategory: string | null;
  exclusionReason: string | null;
  categorizationNote: string | null;
  category: { id: string; name: string } | null;
  account: { id: string; name: string };
  statement: { id: string; periodLabel: string };
};

const inputClass = "mt-2 w-full border border-line bg-white/70 px-3 py-2";

export function TransactionDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [transaction, setTransaction] = useState<TransactionDetail | null>(null);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [description, setDescription] = useState("");
  const [merchant, setMerchant] = useState("");
  const [transactionDate, setTransactionDate] = useState("");
  const [amount, setAmount] = useState("");
  const [direction, setDirection] = useState<"debit" | "credit">("debit");
  const [categoryId, setCategoryId] = useState("");
  const [notes, setNotes] = useState("");
  const [isTransfer, setIsTransfer] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      api<{ transaction: TransactionDetail }>(`/api/transactions/${id}`),
      api<{ categories: CategoryOption[] }>("/api/categories"),
    ])
      .then(([transactionData, categoryData]) => {
        if (!active) {
          return;
        }
        const row = transactionData.transaction;
        setTransaction(row);
        setDescription(row.description);
        setMerchant(row.merchant ?? "");
        setTransactionDate(row.transactionDate);
        setAmount(row.amount);
        setDirection(row.direction);
        setCategoryId(row.category?.id ?? "");
        setNotes(row.notes ?? "");
        setIsTransfer(row.isTransfer);
        setCategories(categoryData.categories);
      })
      .catch((caught: unknown) => {
        if (active) {
          setError(caught instanceof Error ? caught.message : "Could not load this transaction.");
        }
      });
    return () => {
      active = false;
    };
  }, [id]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSaved(false);
    try {
      const data = await api<{ transaction: TransactionDetail }>(`/api/transactions/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          description,
          merchant,
          transactionDate,
          amount,
          direction,
          categoryId: categoryId || null,
          notes,
          isTransfer,
        }),
      });
      setTransaction(data.transaction);
      setIsTransfer(data.transaction.isTransfer);
      setSaved(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the transaction.");
    }
  }

  async function remove() {
    if (!transaction || !window.confirm(`Delete ${transaction.description}?`)) {
      return;
    }
    try {
      await api(`/api/transactions/${id}`, { method: "DELETE" });
      navigate("/transactions");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete the transaction.");
    }
  }

  if (!transaction) {
    return <p className="pt-8 text-ink/70">{error ?? "Loading the transaction…"}</p>;
  }

  return (
    <section className="pt-8">
      <p className="text-sm uppercase tracking-[0.14em] text-bronze">
        {transaction.account.name} · {transaction.statement.periodLabel}
      </p>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-serif text-4xl text-ink">{transaction.description}</h1>
        <div className="flex gap-4 text-sm">
          <Link className="underline" to={`/statements/${transaction.statement.id}`}>
            Statement
          </Link>
          <Link className="underline" to="/transactions">
            All transactions
          </Link>
          <button className="underline" type="button" onClick={() => void remove()}>
            Delete
          </button>
        </div>
      </div>
      {transaction.importedDescription && transaction.importedDescription !== transaction.description ? (
        <p className="mt-3 text-sm text-ink/70">Imported as {transaction.importedDescription}</p>
      ) : null}
      <p className="mt-2 text-sm text-ink/70">
        {transaction.includeInSpending ? "Included in spending" : "Excluded from spending"}
        {transaction.currency ? ` · ${transaction.currency}` : ""}
        {transaction.categorySource ? ` · ${transaction.categorySource}` : ""}
        {transaction.subcategory ? ` · ${transaction.subcategory}` : ""}
      </p>
      {transaction.categorizationNote ? (
        <p className="mt-2 max-w-xl text-sm text-ink/70">{transaction.categorizationNote}</p>
      ) : null}
      {transaction.exclusionReason ? (
        <p className="mt-2 text-sm text-ink/70">{transaction.exclusionReason}</p>
      ) : null}

      <form className="mt-8 grid max-w-xl gap-4" onSubmit={onSubmit}>
        <label className="block text-sm">
          Description
          <input className={inputClass} value={description} onChange={(event) => setDescription(event.target.value)} required />
        </label>
        <label className="block text-sm">
          Merchant
          <input className={inputClass} value={merchant} onChange={(event) => setMerchant(event.target.value)} />
        </label>
        <label className="block text-sm">
          Date
          <input
            className={inputClass}
            type="date"
            value={transactionDate}
            onChange={(event) => setTransactionDate(event.target.value)}
            required
          />
        </label>
        <label className="block text-sm">
          Amount
          <input className={inputClass} value={amount} onChange={(event) => setAmount(event.target.value)} required />
        </label>
        <label className="block text-sm">
          Direction
          <select
            className={inputClass}
            value={direction}
            onChange={(event) => setDirection(event.target.value as TransactionDetail["direction"])}
          >
            <option value="debit">Debit</option>
            <option value="credit">Credit</option>
          </select>
        </label>
        <label className="block text-sm">
          Category
          <select
            className={inputClass}
            value={categoryId}
            onChange={(event) => {
              const next = event.target.value;
              setCategoryId(next);
              const name = categories.find((category) => category.id === next)?.name;
              if (name === "Transfer") {
                setIsTransfer(true);
              } else if (name) {
                setIsTransfer(false);
              }
            }}
          >
            <option value="">Uncategorized</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={isTransfer} onChange={(event) => setIsTransfer(event.target.checked)} />
          Transfer
        </label>
        <label className="block text-sm">
          Notes
          <input className={inputClass} value={notes} onChange={(event) => setNotes(event.target.value)} />
        </label>
        {error ? (
          <p className="text-sm" role="alert">
            {error}
          </p>
        ) : null}
        {saved ? <p className="text-sm">Saved.</p> : null}
        <button className="w-fit bg-ink px-4 py-2 text-paper" type="submit">
          Save
        </button>
      </form>
    </section>
  );
}
