// Shapes database rows into API responses. The storage key never leaves the server.
import { capabilitiesOf, type AccessFacts } from "../../policy/decide.js";

type DocFields = {
  id: string;
  ownerId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  pageCount: number;
  sha256: string;
  createdAt: Date;
};

export function presentDocument(doc: DocFields, facts: Omit<AccessFacts, "document">) {
  const found = capabilitiesOf({ ...facts, document: { ownerId: doc.ownerId } });
  return {
    id: doc.id,
    name: doc.originalName,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    pageCount: doc.pageCount,
    sha256: doc.sha256,
    createdAt: doc.createdAt,
    ownerId: doc.ownerId,
    access: found && {
      relationship: found.relationship,
      level: facts.level,
      canView: found.capabilities.has("view"),
      canDownload: found.capabilities.has("download"),
      canManage: found.capabilities.has("manage"),
    },
  };
}
