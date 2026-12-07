import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { api } from "../api/client.ts";
import { useAuth, type User } from "../auth/AuthProvider.tsx";

const inputClass = "mt-2 w-full border border-line bg-white/70 px-3 py-2";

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
    <main className="mx-auto flex min-h-svh max-w-md flex-col px-6 py-16">
      <p className="text-sm font-medium tracking-[0.18em] text-bronze uppercase">TallyHo</p>
      <h1 className="mt-4 font-serif text-4xl text-ink">{title}</h1>
      <form className="mt-8" onSubmit={onSubmit}>
        <label className="block text-sm" htmlFor="email">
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
        <label className="mt-4 block text-sm" htmlFor="password">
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
        </label>
        {error ? (
          <p className="mt-4 text-sm" role="alert">
            {error}
          </p>
        ) : null}
        <button className="mt-6 bg-ink px-4 py-2 text-paper disabled:opacity-60" disabled={pending} type="submit">
          {submitLabel}
        </button>
      </form>
      <Link className="mt-6 text-sm underline" to={alternate.to}>
        {alternate.label}
      </Link>
    </main>
  );
}
