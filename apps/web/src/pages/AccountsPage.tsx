import { Plus, WalletCards } from "lucide-react";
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

const inputClass = "control w-full";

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
    <div className="flex flex-col gap-6">
      <div>
        <div className="mb-2 text-xs font-semibold text-primary">Your workspace</div>
        <h1 className="text-3xl font-semibold tracking-tight">Accounts</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Add each bank or card you will upload statements for. Archiving hides an account and keeps its record.
        </p>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[1fr_1.6fr]">
      <form className="card flex flex-col gap-4 p-6" onSubmit={onCreate}>
        <div>
          <h2 className="font-semibold">Add an account</h2>
          <p className="mt-1 text-xs text-muted-foreground">A home for your imported statements.</p>
        </div>
        <label className="label">
          Account name
          <input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} required />
        </label>
        <label className="label">
          Institution
          <input className={inputClass} value={institutionName} onChange={(event) => setInstitutionName(event.target.value)} />
        </label>
        <label className="label">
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
        <button className="primary-button self-start" type="submit">
          <Plus size={16} /> Add account
        </button>
      </form>
      <section className="card p-6">
        <div className="flex justify-between">
          <div>
            <h2 className="font-semibold">Your accounts</h2>
            <p className="mt-1 text-xs text-muted-foreground">Accounts you have added to TallyHo.</p>
          </div>
        </div>

      <label className="mt-5 flex items-center gap-2 text-sm">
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

      {visible.length === 0 ? <p className="py-12 text-center text-sm text-muted-foreground">No accounts yet.</p> : null}

      <ul>
        {visible.map((account) => (
          <li key={account.id} className="mt-5 border-t border-border pt-5">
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
              <div className="flex flex-wrap items-center gap-4">
                <span className="flex size-10 items-center justify-center rounded-md bg-[#edf3ed] text-primary">
                  <WalletCards size={19} />
                </span>
                <div className="flex-1">
                  <p className="font-semibold">{account.name}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {labelFor(account.accountType)}
                    {account.institutionName ? ` · ${account.institutionName}` : ""} · {account.currency}
                    {account.archivedAt ? " · Archived" : ""}
                  </p>
                </div>
                <div className="flex gap-3 text-sm">
                  <button className="text-button text-xs" type="button" onClick={() => setEditingId(account.id)}>
                    Edit
                  </button>
                  <button className="text-xs text-muted-foreground" type="button" onClick={() => void archive(account)}>
                    {account.archivedAt ? "Restore" : "Archive"}
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      </section>
      </div>
    </div>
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
      <label className="label">
        Name
        <input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} required />
      </label>
      <label className="label">
        Institution
        <input
          className={inputClass}
          value={institutionName}
          onChange={(event) => setInstitutionName(event.target.value)}
        />
      </label>
      <label className="label">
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
        <button className="primary-button" type="submit">
          Save
        </button>
        <button className="text-button text-xs" type="button" onClick={onCancel}>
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
