import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api/client.ts";

export type FinancialAccount = {
  id: string;
  name: string;
  institutionName: string | null;
  accountType: "chequing" | "savings" | "credit_card" | "other";
  currency: string;
  archivedAt: string | null;
};

const accountTypes: Array<{ value: FinancialAccount["accountType"]; label: string }> = [
  { value: "credit_card", label: "Credit card" },
  { value: "chequing", label: "Chequing" },
  { value: "savings", label: "Savings" },
  { value: "other", label: "Other" },
];

const inputClass = "mt-2 w-full border border-line bg-white/70 px-3 py-2";

export function AccountsPage() {
  const [accounts, setAccounts] = useState<FinancialAccount[]>([]);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [institutionName, setInstitutionName] = useState("");
  const [accountType, setAccountType] = useState<FinancialAccount["accountType"]>("credit_card");
  const [editingId, setEditingId] = useState<string | null>(null);

  async function load(showArchived = includeArchived) {
    const query = showArchived ? "?includeArchived=true" : "";
    const data = await api<{ accounts: FinancialAccount[] }>(`/api/accounts${query}`);
    setAccounts(data.accounts);
  }

  useEffect(() => {
    let active = true;
    load(includeArchived)
      .catch((caught: unknown) => {
        if (active) {
          setError(caught instanceof Error ? caught.message : "Could not load accounts.");
        }
      });
    return () => {
      active = false;
    };
  }, [includeArchived]);

  async function onCreate(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await api("/api/accounts", {
        method: "POST",
        body: JSON.stringify({
          name,
          institutionName,
          accountType,
        }),
      });
      setName("");
      setInstitutionName("");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the account.");
    }
  }

  async function archive(account: FinancialAccount) {
    const verb = account.archivedAt ? "Restore" : "Archive";
    if (!window.confirm(`${verb} ${account.name}?`)) {
      return;
    }
    setError(null);
    try {
      if (account.archivedAt) {
        await api(`/api/accounts/${account.id}`, {
          method: "PATCH",
          body: JSON.stringify({ archived: false }),
        });
      } else {
        await api(`/api/accounts/${account.id}`, { method: "DELETE" });
      }
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update the account.");
    }
  }

  const visible = includeArchived ? accounts : accounts.filter((account) => !account.archivedAt);

  return (
    <section className="pt-8">
      <h1 className="font-serif text-4xl text-ink">Accounts</h1>
      <p className="mt-3 max-w-xl text-ink/80">
        Add each bank or card you will upload statements for. Archiving hides an account and keeps
        its record.
      </p>

      <form className="mt-8 grid gap-4 border border-line bg-white/40 p-4 sm:grid-cols-2" onSubmit={onCreate}>
        <label className="block text-sm">
          Name
          <input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} required />
        </label>
        <label className="block text-sm">
          Institution
          <input
            className={inputClass}
            value={institutionName}
            onChange={(event) => setInstitutionName(event.target.value)}
          />
        </label>
        <label className="block text-sm">
          Type
          <select
            className={inputClass}
            value={accountType}
            onChange={(event) => setAccountType(event.target.value as FinancialAccount["accountType"])}
          >
            {accountTypes.map((type) => (
              <option key={type.value} value={type.value}>
                {type.label}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-end">
          <button className="bg-ink px-4 py-2 text-paper" type="submit">
            Add account
          </button>
        </div>
      </form>

      <label className="mt-6 flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={includeArchived}
          onChange={(event) => setIncludeArchived(event.target.checked)}
        />
        Show archived
      </label>

      {error ? (
        <p className="mt-4 text-sm" role="alert">
          {error}
        </p>
      ) : null}

      {visible.length === 0 ? <p className="mt-8 text-ink/70">No accounts yet.</p> : null}

      <ul className="mt-6 divide-y divide-line border-t border-line">
        {visible.map((account) => (
          <li key={account.id} className="py-4">
            {editingId === account.id ? (
              <EditAccount
                account={account}
                onCancel={() => setEditingId(null)}
                onSaved={async () => {
                  setEditingId(null);
                  await load();
                }}
              />
            ) : (
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-serif text-2xl text-ink">{account.name}</p>
                  <p className="mt-1 text-sm text-ink/70">
                    {labelFor(account.accountType)}
                    {account.institutionName ? ` · ${account.institutionName}` : ""} · {account.currency}
                    {account.archivedAt ? " · Archived" : ""}
                  </p>
                </div>
                <div className="flex gap-3 text-sm">
                  <button className="underline" type="button" onClick={() => setEditingId(account.id)}>
                    Edit
                  </button>
                  <button className="underline" type="button" onClick={() => void archive(account)}>
                    {account.archivedAt ? "Restore" : "Archive"}
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function EditAccount({
  account,
  onCancel,
  onSaved,
}: {
  account: FinancialAccount;
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(account.name);
  const [institutionName, setInstitutionName] = useState(account.institutionName ?? "");
  const [accountType, setAccountType] = useState(account.accountType);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await api(`/api/accounts/${account.id}`, {
        method: "PATCH",
        body: JSON.stringify({ name, institutionName, accountType }),
      });
      await onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the account.");
    }
  }

  return (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={onSubmit}>
      <label className="block text-sm">
        Name
        <input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} required />
      </label>
      <label className="block text-sm">
        Institution
        <input
          className={inputClass}
          value={institutionName}
          onChange={(event) => setInstitutionName(event.target.value)}
        />
      </label>
      <label className="block text-sm">
        Type
        <select
          className={inputClass}
          value={accountType}
          onChange={(event) => setAccountType(event.target.value as FinancialAccount["accountType"])}
        >
          {accountTypes.map((type) => (
            <option key={type.value} value={type.value}>
              {type.label}
            </option>
          ))}
        </select>
      </label>
      <div className="flex items-end gap-3">
        <button className="bg-ink px-4 py-2 text-paper" type="submit">
          Save
        </button>
        <button className="underline" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {error ? (
        <p className="text-sm sm:col-span-2" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

function labelFor(accountType: FinancialAccount["accountType"]) {
  return accountTypes.find((type) => type.value === accountType)?.label ?? accountType;
}
