# Zoltree SiteBooks — Security Model

---

## 1. Threat Model & Security Controls

| Domain | Control Implementation |
|---|---|
| **Password Security** | Argon2id (or bcrypt cost 12 fallback) with per-user salt; minimum password policy (8+ chars, complexity validation); never logged or returned in APIs. |
| **Session Management** | Short-lived JWT Access Token (15m) + Rotating Refresh Token (7d) stored in `HttpOnly`, `Secure` (prod), `SameSite=Lax` cookies; SHA-256 hashed refresh tokens in `user_sessions` enabling instant revocation. |
| **CSRF Protection** | Double-submit / custom header (`X-Requested-With` / Origin check) + `SameSite=Lax` cookies. |
| **Tenant Isolation** | Every domain query requires `ctx.organizationId`. Prisma repository helpers enforce `where: { organizationId: ctx.organizationId }`. Integration tests verify cross-tenant read/write attempts return `404`/`403`. |
| **Project-Level Authorization** | Middleware verifies `ctx.assignedProjectIds === 'ALL' || ctx.assignedProjectIds.includes(projectId)`. Supervisors & Clients cannot access unassigned projects. |
| **Client Data Redaction** | Explicit serializer for `CLIENT` role strips internal worker wages, bank details, vendor payables, purchase costs (unless contract-billed line items on issued invoices), and margins. |
| **PII & Bank Data Encryption** | Worker bank account numbers, IFSC, UPI IDs, and organization bank account numbers encrypted at rest using AES-256-GCM (`ENCRYPTION_KEY` 32-byte env secret) with random 12-byte IV per record; masked (`XXXX1234`) in standard list views and hidden from unauthorized roles. |
| **File Upload & Storage Security** | Whitelist MIME types (`image/jpeg`, `image/png`, `image/webp`, `application/pdf`), max size limit (10 MB), magic-byte signature verification, private S3 bucket (no public ACLs), served exclusively through authenticated `/api/v1/attachments/:id/download` endpoint after tenant + project check. |
| **Input Validation & Rate Limiting** | Strict Zod schemas on every request body/query/param; `express-rate-limit` on auth endpoints (10 req/min/IP), pairing endpoints, and general API endpoints; Helmet security headers. |
| **Telegram Security** | Mandatory `X-Telegram-Bot-Api-Secret-Token` validation; cryptographic single-use expiring pairing codes; no username-based auth; shared RBAC enforcement; confirmation guards & idempotent `updateId` deduplication. |
| **Financial Immutability & Audit** | No hard deletion of financial records (`wage_accruals`, `worker_payments`, `expenses`, `payments`, `invoices`). Corrections require reversal/adjustment with justification logged in `audit_logs` (`actorUserId`, `channel`, `ipAddress`, `before`, `after`). |
| **Encrypted Backups & Recovery** | Automated daily `pg_dump --format=custom` compressed & encrypted via AES-256-GCM / OpenSSL using `BACKUP_ENCRYPTION_KEY`, stored in S3 backup prefix, with documented & tested `restore.sh` verification. |
