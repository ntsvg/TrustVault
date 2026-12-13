-- Actions for denied reads (probing a document id, or the audit log).
ALTER TYPE "AuditAction" ADD VALUE 'DOCUMENT_METADATA_READ';
ALTER TYPE "AuditAction" ADD VALUE 'AUDIT_READ';
