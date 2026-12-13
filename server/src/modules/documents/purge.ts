// Secure deletion, second half. Deleting a document is two steps:
//   1. (database transaction, audited) status -> DELETED. From this instant nobody can read it.
//   2. (this file) remove the bytes from storage, then stamp purgedAt.
// Step 2 is retried by a sweep, so a storage outage delays the purge but never leaves a
// document readable, and never loses track of bytes that still need removing.
import type { Db } from "../../db/prisma.js";
import { deleteWithRetry, type ObjectStore } from "../../storage/objectStore.js";

export async function purgeDocument(db: Db, store: ObjectStore, doc: { id: string; storageKey: string }, now: Date): Promise<boolean> {
  if (!(await deleteWithRetry(store, doc.storageKey))) return false;
  await db.document.updateMany({ where: { id: doc.id, status: "DELETED", purgedAt: null }, data: { purgedAt: now } });
  return true;
}

export async function purgePending(db: Db, store: ObjectStore, now: () => Date, batch = 50): Promise<number> {
  const pending = await db.document.findMany({
    where: { status: "DELETED", purgedAt: null },
    select: { id: true, storageKey: true },
    take: batch,
  });
  let purged = 0;
  for (const doc of pending) if (await purgeDocument(db, store, doc, now())) purged += 1;
  return purged;
}
