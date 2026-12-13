// The authorization rules, as ONE pure function with no database access.
// Every document route asks this function; there is no other place where "may this user do X
// to this document?" is decided. Being pure, it is unit-tested exhaustively.
//
//   relationship   metadata  view  download  manage  appoint
//   owner             yes     yes     yes      yes     yes
//   delegated admin   yes     no      no       yes     no      (+ whatever a share gives them)
//   shared VIEW       yes     yes     no       no      no
//   shared DOWNLOAD   yes     yes     yes      no      no
//   anyone else       -> 404 (the document is indistinguishable from one that does not exist)
//
// "manage" = share, revoke, delete, read the document's audit trail.
// A global ADMIN role alone grants nothing: only an active per-document delegation does.
export type Capability = "metadata" | "view" | "download" | "manage" | "appoint";
export type Level = "VIEW" | "DOWNLOAD";

export type AccessFacts = {
  // null when the document does not exist or has been deleted.
  document: { ownerId: string } | null;
  actor: { id: string; role: "USER" | "ADMIN" };
  hasActiveDelegation: boolean; // an unrevoked document_admins row for this actor
  level: Level | null; // the actor's unrevoked permission, if any
};

export type Relationship = "owner" | "admin" | "shared";

export type Decision =
  | { allowed: true; relationship: Relationship; capabilities: ReadonlySet<Capability> }
  | { allowed: false; status: 404 | 403; reason: string };

export function capabilitiesOf(facts: AccessFacts): { relationship: Relationship; capabilities: Set<Capability> } | null {
  const { document, actor } = facts;
  if (!document) return null;

  if (document.ownerId === actor.id) {
    return { relationship: "owner", capabilities: new Set<Capability>(["metadata", "view", "download", "manage", "appoint"]) };
  }

  const capabilities = new Set<Capability>();
  let relationship: Relationship | null = null;

  // A delegation only counts while the user still holds the global ADMIN role.
  if (facts.hasActiveDelegation && actor.role === "ADMIN") {
    relationship = "admin";
    capabilities.add("metadata");
    capabilities.add("manage");
  }
  if (facts.level) {
    relationship ??= "shared";
    capabilities.add("metadata");
    capabilities.add("view");
    if (facts.level === "DOWNLOAD") capabilities.add("download");
  }
  return relationship ? { relationship, capabilities } : null;
}

export function decide(facts: AccessFacts, capability: Capability): Decision {
  if (!facts.document) return { allowed: false, status: 404, reason: "not_found" };
  const found = capabilitiesOf(facts);
  if (!found) return { allowed: false, status: 404, reason: "no_relationship" };
  if (!found.capabilities.has(capability)) return { allowed: false, status: 403, reason: `lacks_${capability}` };
  return { allowed: true, ...found };
}
