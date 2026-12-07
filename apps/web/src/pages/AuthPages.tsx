import { ChartNoAxesColumnIncreasing } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { api } from "../api/client.ts";
import { useAuth, type User } from "../auth/AuthProvider.tsx";

const inputClass = "control w-full";

export function LoginPage() {
  return (
    <CredentialForm
      title="Sign in"
      submitLabel="Sign in"
      path="/api/auth/login"
      alternate={{ to: "/register", label: "Create an account" }}
    />
  );
}

export function RegisterPage() {
  return (
    <CredentialForm
      title="Create an account"
      submitLabel="Create account"
      path="/api/auth/register"
      alternate={{ to: "/login", label: "Sign in" }}
    />
  );
}

function CredentialForm({
  title,
  submitLabel,
  path,
  alternate,
}: {
  title: string;
  submitLabel: string;
  path: string;
  alternate: { to: string; label: string };
}) {
  const { state, setUser } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (state.status === "signed-in") {
    return <Navigate to="/accounts" replace />;
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (password.length < 12) {
      setError("Use at least 12 characters.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const data = await api<{ user: User }>(path, {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      setUser(data.user);
      navigate("/accounts");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The request could not be completed.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="flex min-h-svh items-center justify-center bg-background px-5 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center justify-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <ChartNoAxesColumnIncreasing size={19} />
          </span>
          <span className="text-xl font-bold tracking-tight">
            TallyHo<span className="text-primary">.</span>
          </span>
        </div>
        <form className="card flex flex-col gap-5 p-7" onSubmit={onSubmit}>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              {path.endsWith("register")
                ? "A clearer picture of your spending starts here."
                : "Sign in to see your spending at a glance."}
            </p>
          </div>
          <label className="label" htmlFor="email">
            Email
            <input
              id="email"
              className={inputClass}
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          <label className="label" htmlFor="password">
            Password
            <input
              id="password"
              className={inputClass}
              type="password"
              autoComplete={path.endsWith("register") ? "new-password" : "current-password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
              minLength={12}
            />
            <span className="text-xs font-normal text-muted-foreground">Use at least 12 characters.</span>
          </label>
          {error ? (
            <p className="text-sm" role="alert">
              {error}
            </p>
          ) : null}
          <button className="primary-button w-full" disabled={pending} type="submit">
            {submitLabel}
          </button>
          <p className="text-center text-xs text-muted-foreground">
            <Link className="text-button" to={alternate.to}>
              {alternate.label}
            </Link>
          </p>
        </form>
      </div>
    </main>
  );
}
