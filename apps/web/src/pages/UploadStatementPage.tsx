import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { api } from "../api/client.ts";

type AccountOption = {
  id: string;
  name: string;
  archivedAt: string | null;
};

type UploadResult = {
  statements: Array<{ id: string; periodLabel: string }>;
  failures: Array<{ filename: string; message: string }>;
};

const inputClass = "control w-full";

export function UploadStatementPage() {
  const navigate = useNavigate();
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [accountId, setAccountId] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<UploadResult["statements"]>([]);
  const [failures, setFailures] = useState<UploadResult["failures"]>([]);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let active = true;
    api<{ accounts: AccountOption[] }>("/api/accounts")
      .then((data) => {
        if (!active) {
          return;
        }
        const open = data.accounts.filter((account) => !account.archivedAt);
        setAccounts(open);
        setAccountId(open[0]?.id ?? "");
      })
      .catch((caught: unknown) => {
        if (active) {
          setError(caught instanceof Error ? caught.message : "Could not load accounts.");
        }
      });
    return () => {
      active = false;
    };
  }, []);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (files.length === 0) {
      setError("Choose a PDF file.");
      return;
    }
    setPending(true);
    setError(null);
    setCreated([]);
    setFailures([]);
    const body = new FormData();
    body.set("accountId", accountId);
    for (const file of files) {
      body.append("files", file);
    }
    try {
      const data = await api<UploadResult>("/api/statements", { method: "POST", body });
      if (data.failures.length === 0 && data.statements.length === 1 && data.statements[0]) {
        navigate(`/statements/${data.statements[0].id}`);
        return;
      }
      if (data.failures.length === 0) {
        navigate("/statements");
        return;
      }
      setCreated(data.statements);
      setFailures(data.failures);
      setPending(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The upload could not be started.");
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Upload a statement</h1>
        <p className="mt-2 max-w-xl text-sm text-muted-foreground">
          Choose one or more BMO credit-card statement PDFs. The statement period is read from each file.
        </p>
      </div>

      {accounts.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Create an account before uploading. <Link className="text-button" to="/accounts">Your accounts</Link>
        </p>
      ) : (
        <form className="card flex max-w-2xl flex-col gap-5 p-6" onSubmit={onSubmit}>
          <label className="label">
            Account
            <select
              className={inputClass}
              value={accountId}
              onChange={(event) => setAccountId(event.target.value)}
              required
            >
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </select>
          </label>
          <label className="label">
            PDF files
            <input
              className={inputClass}
              type="file"
              accept="application/pdf,.pdf"
              multiple
              onChange={(event) => setFiles([...(event.target.files ?? [])])}
              required
            />
          </label>
          {files.length > 0 ? (
            <ul className="text-sm text-muted-foreground">
              {files.map((file) => (
                <li key={`${file.name}-${file.size}`}>{file.name}</li>
              ))}
            </ul>
          ) : null}
          {error ? (
            <p className="text-sm" role="alert">
              {error}
            </p>
          ) : null}
          {created.length > 0 ? (
            <ul className="text-sm">
              {created.map((statement) => (
                <li key={statement.id}>
                  <Link className="text-button" to={`/statements/${statement.id}`}>
                    {statement.periodLabel}
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
          {failures.length > 0 ? (
            <ul className="text-sm" role="alert">
              {failures.map((failure) => (
                <li key={failure.filename}>
                  {failure.filename}: {failure.message}
                </li>
              ))}
            </ul>
          ) : null}
          <button className="primary-button self-start" disabled={pending} type="submit">
            Upload
          </button>
        </form>
      )}
    </div>
  );
}
