import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { describeError } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Alert, Badge, Button, Card, ConfirmDialog, PageHeader } from "../components/ui";

export function Profile() {
  const { user, logout, logoutAll } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      navigate("/", { replace: true });
    } catch (e) {
      // The local state is already cleared by the auth provider; still tell the user if the server could not be reached.
      setError(describeError(e, "Could not sign out on the server. Your session may still be active until it expires."));
      setBusy(false);
      setConfirmAll(false);
    }
  }

  if (!user) return null;
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader title="Your profile" subtitle="Your account and active sessions." />
      {error && <Alert tone="error">{error}</Alert>}
      <Card title="Account">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wider text-slate-500">Name</dt>
            <dd className="mt-1 text-slate-800">{user.displayName}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wider text-slate-500">Email</dt>
            <dd className="mt-1 break-all text-slate-800">{user.email}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wider text-slate-500">Role</dt>
            <dd className="mt-1"><Badge tone={user.role === "ADMIN" ? "amber" : "neutral"}>{user.role === "ADMIN" ? "Admin" : "User"}</Badge></dd>
          </div>
        </dl>
        <p className="mt-4 text-xs text-slate-500">Your email address has not been verified (TrustVault does not verify email ownership).</p>
      </Card>
      <Card title="Sessions">
        <p className="mb-4 text-sm text-slate-600">
          Sessions end after 30 minutes without activity, or 8 hours after sign-in. You can end this one now, or every session on every device.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" loading={busy && !confirmAll} onClick={() => run(logout)}>
            Log out
          </Button>
          <Button variant="danger" onClick={() => setConfirmAll(true)} disabled={busy}>
            Log out everywhere
          </Button>
        </div>
      </Card>
      {confirmAll && (
        <ConfirmDialog
          title="Log out everywhere?"
          confirmLabel="Log out all sessions"
          busy={busy}
          onCancel={() => setConfirmAll(false)}
          onConfirm={() => run(logoutAll)}
          message="Every session of your account, on every device, will end immediately, including this one."
        />
      )}
    </div>
  );
}
