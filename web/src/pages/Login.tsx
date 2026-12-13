import { useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { ApiError, describeError } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { AuthShell } from "../components/AuthShell";
import { Alert, Button, Field } from "../components/ui";
import { normalizeEmail, validateEmail } from "../lib/validation";

export function Login() {
  const { login, status, sessionEnded } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? "/dashboard";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (status === "authenticated" && !busy) return <Navigate to={from} replace />;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const found = { email: validateEmail(email) ?? undefined, password: password ? undefined : "Password is required" };
    setErrors(found);
    if (found.email || found.password) return;

    setBusy(true);
    try {
      await login(normalizeEmail(email), password);
      navigate(from, { replace: true });
    } catch (error) {
      setPassword("");
      setFormError(error instanceof ApiError && error.status === 401 ? "Invalid email or password." : describeError(error, "Login failed. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Log in"
      subtitle={
        <>
          New to TrustVault?{" "}
          <Link to="/register" className="font-medium text-brand-300 underline decoration-brand-300/40 underline-offset-4 hover:decoration-brand-300">
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {sessionEnded && !formError && <Alert tone="info">Your session has ended. Please log in again.</Alert>}
        {formError && <Alert tone="error">{formError}</Alert>}
        <Field label="Email" type="email" autoComplete="username" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} />
        <Field label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} />
        <Button type="submit" loading={busy} className="w-full !min-h-12 !text-base">
          {busy ? "Logging in" : "Log in"}
        </Button>
        <p className="text-center text-xs leading-relaxed text-slate-500">
          Your session lives in a secure, HttpOnly cookie. TrustVault never stores it where scripts can read it.
        </p>
      </form>
    </AuthShell>
  );
}
