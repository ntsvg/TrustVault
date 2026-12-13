import { Alert } from "./ui";

// The documented limitation (docs/SECURITY.md): the server does not verify email addresses.
export function EmailVerificationWarning({ where }: { where: "register" | "share" }) {
  return (
    <Alert tone="warning" title="Email addresses are not verified">
      {where === "register"
        ? "TrustVault does not check that you own the email address you register with. Anyone can register any address, so use TrustVault only with people you trust."
        : "TrustVault does not verify email ownership. Someone could have registered this address before its real owner. Confirm with the recipient that this is the account they registered before you share."}
    </Alert>
  );
}
