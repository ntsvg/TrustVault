import type { Access } from "../api/types";
import { DownloadIcon, EyeIcon, KeyIcon, ShieldIcon } from "./icons";
import { Badge } from "./ui";

// Shows what the SERVER says the caller is. Purely informational.
export function AccessBadge({ access }: { access: Access }) {
  if (!access) return <Badge>No access</Badge>;
  if (access.relationship === "owner") return <Badge tone="navy"><ShieldIcon className="size-3.5" />Owner</Badge>;
  const parts = [];
  if (access.relationship === "admin") parts.push(<Badge key="a" tone="amber"><KeyIcon className="size-3.5" />Delegated admin</Badge>);
  if (access.level) parts.push(<LevelBadge key="l" level={access.level} />);
  return <span className="inline-flex flex-wrap gap-1.5">{parts}</span>;
}

/** The two permission levels, always shown the same way: View only (blue eye) and View + Download (green arrow). */
export function LevelBadge({ level }: { level: "VIEW" | "DOWNLOAD" }) {
  return level === "DOWNLOAD" ? (
    <Badge tone="green"><DownloadIcon className="size-3.5" />View + Download</Badge>
  ) : (
    <Badge tone="blue"><EyeIcon className="size-3.5" />View only</Badge>
  );
}
