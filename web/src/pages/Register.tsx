import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ApiError, describeError } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { EmailVerificationWarning } from "../components/EmailWarning";
import { AuthShell } from "../components/AuthShell";
import { Alert, Button, Field, buttonClass } from "../components/ui";
import { normalizeEmail, validateEmail, validateName, validatePassword } from "../lib/validation";

type Errors = Partial<Record<"displayName" | "email" | "password" | "confirm", string>>;

export function Register() {
  const { register } = useAuth();
  const [form, setForm] = useState({ displayName: "", email: "", password: "", confirm: "" });
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: event.target.value }));

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const found: Errors = {
      displayName: validateName(form.displayName) ?? undefined,
      email: validateEmail(form.email) ?? undefined,
      password: validatePassword(form.password, form.email) ?? undefined,
      confirm: form.confirm !== form.password ? "Passwords do not match" : undefined,
    };
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;

    setBusy(true);
    try {
      await register({ displayName: form.displayName.trim(), email: normalizeEmail(form.email), password: form.password });
      setDone(normalizeEmail(form.email));
      setForm({ displayName: "", email: "", password: "", confirm: "" });
    } catch (error) {
      if (error instanceof ApiError && error.status === 400 && error.fields) {
        // The server's field messages, shown next to the fields.
        setErrors({ displayName: error.fields.displayName, email: error.fields.email, password: error.fields.password });
        setFormError("Please correct the highlighted fields.");
      } else if (error instanceof ApiError && error.status === 409) {
        setFormError("An account with this email already exists. Try logging in instead.");
      } else {
        setFormError(describeError(error, "Registration failed. Please try again."));
      }
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <AuthShell title="You're in" subtitle="One more step.">
        <div className="space-y-5">
          <Alert tone="success" title="Account created">
            Your account for {done} is ready. Registering does not sign you in, so log in to continue.
          </Alert>
          <Link to="/login" className={buttonClass("primary", "w-full !min-h-12")}>
            Go to log in
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Create your account"
      subtitle={
        <>
          Already registered?{" "}
          <Link to="/login" className="font-medium text-brand-300 underline decoration-brand-300/40 underline-offset-4 hover:decoration-brand-300">
            Log in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {formError && <Alert tone="error">{formError}</Alert>}
        <Field label="Name" autoComplete="name" value={form.displayName} onChange={set("displayName")} error={errors.displayName} />
        <Field label="Email" type="email" autoComplete="email" placeholder="you@company.com" value={form.email} onChange={set("email")} error={errors.email} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Password"
            type="password"
            autoComplete="new-password"
            value={form.password}
            onChange={set("password")}
            error={errors.password}
            hint="15 to 128 characters. A long passphrase is best."
          />
          <Field label="Confirm password" type="password" autoComplete="new-password" value={form.confirm} onChange={set("confirm")} error={errors.confirm} />
        </div>
        <EmailVerificationWarning where="register" />
        <Button type="submit" loading={busy} className="w-full !min-h-12 !text-base">
          {busy ? "Creating account" : "Create account"}
        </Button>
      </form>
    </AuthShell>
  );
}
