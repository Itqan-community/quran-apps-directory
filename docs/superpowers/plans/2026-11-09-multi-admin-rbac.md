# Multi-Admin RBAC Implementation Plan (roles, granular permissions, DB sessions, audit trail)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Individual admin accounts with super_admin/staff roles, additive per-user permission toggles, instant-revocable database sessions, and a full audit trail replacing today's single shared account.

**Architecture:** Auth.js v5 switches from JWT to **database sessions** via `@auth/drizzle-adapter` (tables in our Drizzle schema). Full relational RBAC (`roles`/`permissions`/`role_permissions`/`user_permissions`) enforced by plain TypeScript guards (`requirePermissionOrNull` in actions, `can()` for UI gating) — no authz libraries. A single `audit_logs` table written from every admin server action plus Auth.js events.

**Tech Stack:** Next.js 16 (server actions, `proxy.ts`), Auth.js v5 beta + `@auth/drizzle-adapter`, Drizzle ORM + Postgres 16 (`db:push --force`, no SQL migration files), zod 4, vitest (sequential, `TEST_DATABASE_URL`), Playwright (standalone-build webServer on :3210).

**Spec:** `docs/superpowers/specs/2026-11-09-multi-admin-rbac-design.md` — the plan argues from it; read both. The spec's permission catalog (§5), audit event table (§10), and admin UI rules (§11) are authoritative where not repeated here.

## Global Constraints

- New dependency limit: **only `@auth/drizzle-adapter`** may be added. No CASL, no Casbin, nothing else.
- No new environment variables. `ADMIN_EMAIL`/`ADMIN_PASSWORD` keep their current role (bootstrap first super admin); `ADMIN_API_KEY`/`x-admin-key` path untouched.
- Schema changes ship via existing workflow: edit `db/schema.ts` → `npm run db:push --force`. No SQL migration files exist in this repo; do not create any.
- Admin UI copy is **Arabic**, pages live at bare `/admin/*` (outside next-intl); follow existing token/utility classes in `src/components/admin/*` and `docs/` note that this Next 16 may differ from training data — consult `node_modules/next/dist/docs/` when unsure about `proxy.ts`/middleware semantics.
- All FKs to `bigserial` ids use `bigint("x", { mode: "number" })` (house pattern, see `apps.developerId`).
- Vitest runs **sequentially** (`fileParallelism: false`) against `TEST_DATABASE_URL` (postgres://localhost:5433/qad_test) and suites share the DB — fixtures must use suite-unique names (existing suites prefix with `T<nn>…`; this feature's suites use prefix `TB…` for rows and `RBAC-…` helper emails).
- Typecheck with `npx tsc --noEmit` (no dedicated script exists); lint with `npm run lint`; unit tests `npm run test` (the test DB lives in the `db` service of `docker-compose.yml`, exposed at `localhost:5433` with init script `db/init-test-db.sql` — `npm run db:push:test` seeds its schema).
- Every audit write must never fail its action: `logAudit` swallows+logs its own errors (`console.error`); callers do not wrap it in try/catch.
- Shared auth-mock pattern for RBAC unit tests (used by Tasks 3 and 6–9; put it in `tests/helpers/rbac.ts` and reuse — never re-inline it):

```ts
// tests/helpers/rbac.ts (excerpt) — hoisted, so per-test identity switching works:
// export const authState = vi.hoisted(() => ({ userId: null as string | null }));
// vi.mock("@/lib/auth", () => ({
//   auth: async () => (authState.userId ? { user: { id: authState.userId } } : null),
// }));
// Tests then seed users via seedUser(sql, { email, roleSlug, extras }) and set authState.userId.
// authState.userId = null simulates an anonymous visitor (requirePermissionOrNull → login redirect).
```

- Server identity comes **only** from the session (`auth().user.id`); nothing permission/actor-related is accepted as a client parameter.

## Review Focus

Five failure modes the spec implies but no single test fully covers — each is pinned somewhere below:

1. **Deploy-window lockout:** after `db:push` lands, existing `users.role_id` rows are NULL until `seedRbac()` runs; `authorize()` must refuse role-less users (no crash) and seeding must be the immediate next step. → pinned by unit test in Task 2 (`user with NULL role is not granted access`) and deploy-order note in Task 1.
2. **Super-admin self-lockout** via the Users page (deactivating self, or removing own `users:manage`/`audit:read`). → pinned by unit tests in Task 8.
3. **Role deletion with members**: deleting a UI-created role that still has users must be blocked (system roles never deletable). → pinned by unit test in Task 8.
4. **Proxy is no longer a real auth check** (cookie-presence only): a stale/expired `authjs.session-token` cookie passes proxy but must terminate in a login redirect from node-runtime guards, never render an admin page. → pinned by e2e in Task 10 (tamper-cookie test).
5. **UI affordances vs server guards drift** (hidden buttons but callable actions, or visible buttons that fail): every toggled permission changes both a page gate and an action gate; the e2e in Task 10 asserts a permission toggle changes what a staff user sees **and** what succeeds.

---

### Task 1: Schema — RBAC, adapter-session, and audit tables

**Files:**
- Modify: `db/schema.ts`
- Test: `tests/schema.test.ts`
- Note: `docs/deploy-docker.md` gains a one-line deploy-order warning (push → seed) + task 2 links it.

**Interfaces:**
- Produces (imported by every later task from `@/db/schema`): `roles`, `permissions`, `rolePermissions`, `userPermissions`, `accounts`, `sessions`, `verificationTokens`, `auditLogs`; and on `users`: `roleId`, `isActive`, `lastLoginAt`, `emailVerified` (removes `isStaff`).
- `sessions`/`accounts`/`verificationTokens` must mirror **exactly** the shapes exposed by `node_modules/@auth/drizzle-adapter/dist/index.d.ts` (its exported default `tables` object) — same JS field names, DB snake_case columns, same PKs/uniques. Copy from the installed package source, don't guess. `sessions.sessionToken` is the PK; `verificationTokens` PK is `token`.
- Import `primaryKey` from `drizzle-orm/pg-core` for the join tables.

Table definitions (exact):

- `roles`: id bigserial pk, `name` text notNull, `slug` text notNull unique, `description` text default "" notNull, `isSystem` boolean default false notNull, `...baseColumns()`.
- `permissions`: id bigserial pk, `key` text notNull unique, `groupName` text notNull (column `group_name` — avoid the reserved-ish `group`), `nameAr` text notNull, `nameEn` text notNull, `...baseColumns()`.
- `rolePermissions`: `roleId` bigint refs `roles.id` onDelete cascade, `permissionId` bigint refs `permissions.id` onDelete cascade; `primaryKey([roleId, permissionId])`; index `role_permissions_role_idx` on roleId.
- `userPermissions`: `userId` bigint refs `users.id` onDelete cascade, `permissionId` bigint refs `permissions.id` onDelete cascade; `primaryKey([userId, permissionId])`; index `user_permissions_user_idx` on userId.
- `users` changes: **drop** `isStaff`; add `roleId` bigint nullable refs `roles.id` onDelete **restrict** (nullable by design: exists so pre-seed rows don't block push; runtime code treats NULL role = unauthorized, see Task 3), `isActive` boolean default true notNull, `lastLoginAt` timestamp withTimezone nullable, `emailVerified` timestamp withTimezone nullable (required column in the Drizzle adapter's users-table contract).
- `auditLogs` (no baseColumns — immutable rows): id bigserial pk, `actorId` bigint nullable refs `users.id` onDelete **set null**, `action` text notNull, `entityType` text notNull, `entityId` text nullable, `details` jsonb `$type<Record<string, unknown>>()` nullable, `createdAt` timestamp defaultNow notNull; indexes `audit_logs_actor_idx`, `audit_logs_action_idx`, `audit_logs_created_idx`.

- [ ] **Step 1: Write the failing schema tests** — append to `tests/schema.test.ts` a `describe("rbac/audit schema")` block asserting via `information_schema.tables` that `EXPECTED_TABLES` (add `roles`, `permissions`, `role_permissions`, `user_permissions`, `accounts`, `sessions`, `verification_tokens`, `audit_logs` to the existing const) are present, and a `users` column test asserting `role_id`, `is_active`, `last_login_at`, `email_verified` exist and `is_staff` **does not** (query `information_schema.columns`).

- [ ] **Step 2: Run tests to verify they fail** — `npm run test -- tests/schema.test.ts` → FAIL on the new block only.

- [ ] **Step 3: Implement the schema in `db/schema.ts`** per the exact definitions above (copy the adapter table shapes from the package's d.ts as specified). Update `EXPECTED_TABLES` in the test to include the 8 new names.

- [ ] **Step 4: Push and verify tests pass** — run `npm run db:push:test` (test DB) and `npm run db:push --force` (local dev DB) and `npm run test -- tests/schema.test.ts` → PASS. Confirm `.env.local` dev push succeeds **despite** existing `users` rows (that's why roleId/lastLoginAt/emailVerified are nullable).

- [ ] **Step 5: Full typecheck** — `npx tsc --noEmit` → the only expected errors are `src/lib/auth.ts` (`user.isStaff`) and anything referencing `isStaff`; note them — they are fixed in Tasks 3/5, nothing else may break.

- [ ] **Step 6: Deploy-order note** — add to `docs/deploy-docker.md`: after pushing, run `npm run db:seed` immediately (roles must exist before any login attempt); logins fail (not crash) until then.

- [ ] **Step 7: Commit** — `git add db/schema.ts tests/schema.test.ts docs/deploy-docker.md && git commit -m "Schema - RBAC, Auth.js adapter, and audit trail tables"`

---

### Task 2: Permission catalog + `seedRbac()`

**Files:**
- Create: `src/lib/permissions/catalog.ts` (pure data — **zero imports**, so `db/seed.ts` can import it under `node --experimental-strip-types`)
- Create: `db/seed-rbac.ts`
- Modify: `db/seed.ts` (`seedAdmin()` + ordering)
- Test: `tests/seed-rbac.test.ts`

**Interfaces:**
- Produces `src/lib/permissions/catalog.ts`: `PERMISSION_CATALOG` (readonly tuple, `as const` — see spec §5 for the exact 18 keys/Arabic/English names and groups `apps|categories|developers|metadata|submissions|analytics|administration`), `type PermissionKey = (typeof PERMISSION_CATALOG)[number]["key"]`, `PERMISSION_KEYS: readonly PermissionKey[]` (derived), `STAFF_DEFAULT_KEYS: readonly PermissionKey[]` = `["apps:read","categories:read","developers:read","metadata:read","submissions:read","analytics:read"]`. The catalog's `nameAr` strings are the seed-pass drafts from spec §5 (fix wording only at UI polish if obviously wrong).
- Produces `db/seed-rbac.ts`: `export async function seedRbac(sql: postgres.Sql): Promise<void>` — parameterized raw-postgres like `seedAdmin`, so tests run it against the test DB.
- Task 3/8/9 consume `PermissionKey`/`PERMISSION_CATALOG`/`STAFF_DEFAULT_KEYS`.

`seedRbac()` behavior (exact, idempotent):

1. Upsert each catalog permission row (`ON CONFLICT (key) DO UPDATE SET group_name, name_ar, name_en, updated_at = now()`).
2. Upsert `super_admin` and `staff` roles (`is_system = true`).
3. `role_permissions`: super_admin gets **all** `PERMISSION_KEYS`; staff gets `STAFF_DEFAULT_KEYS`; UI-created roles must not be touched. Refresh bundles by delete+insert of only those two roles' rows.
4. **Assign roles:** every user with `role_id IS NULL` gets `super_admin` (today the only such rows are the bootstrap admin; documented comment). **Never** overwrite an existing `role_id`.

- [ ] **Step 1: Write the failing test** — `tests/seed-rbac.test.ts`: connect to `TEST_DATABASE_URL`; insert a user with NULL role (`email 'RBAC-orphan@local.test'`, bcrypt placeholder hash, name 'Orphan'); run `seedRbac(sql)` **twice**; assert: permission table count == 18; `super_admin`/`staff` rows exist with `is_system = true`; super_admin role has 18 `role_permissions`; staff has 6 and the 6 are exactly `STAFF_DEFAULT_KEYS`; every user with NULL role now has `super_admin`; second run changed nothing (counts stable).

- [ ] **Step 2: Run test to verify it fails** — `npm run test -- tests/seed-rbac.test.ts` → FAIL (no catalog/seed yet).

- [ ] **Step 3: Implement** `src/lib/permissions/catalog.ts` and `db/seed-rbac.ts` per the contracts above. In `db/seed.ts`: change `seedAdmin()` to insert only `(email, password_hash, name)` (no `is_staff` — column is gone) and call `await seedRbac(sql)` after it in `main()`.

- [ ] **Step 4: Run seed + tests** — `npm run test -- tests/seed-rbac.test.ts` → PASS; then run `npm run db:seed` against local dev DB (no content source found → it errors by design before seeding; if so, run only the RBAC part: `node --experimental-strip-types --env-file=.env.local -e "import('postgres').then(async ({default: p}) => { const sql = p(process.env.DATABASE_URL, {max:1}); await import('./db/seed-rbac.ts').then(m => m.seedRbac(sql)); await sql.end(); })"` and confirm it logs success.

- [ ] **Step 5: Commit** — `git add src/lib/permissions/catalog.ts db/seed-rbac.ts db/seed.ts tests/seed-rbac.test.ts && git commit -m "RBAC - permission catalog and seedRbac"`

---

### Task 3: Permission resolution, guards, and audit helper

**Files:**
- Create: `src/lib/permissions.ts`
- Create: `src/lib/audit.ts`
- Modify: `src/lib/admin-guard.ts`
- Test: `tests/permissions.test.ts`, `tests/audit.test.ts`

**Interfaces:**

`src/lib/permissions.ts`:
```ts
import { cache } from "react";
import type { PermissionKey } from "@/lib/permissions/catalog";
export type MyAccess = { userId: number; superAdmin: boolean; keys: Set<string> };

/** Resolves the session's user against roles/user_permissions. Returns null for
 * anonymous sessions, users with no role, or isActive=false. React-cache'd: one
 * resolution per server action/page render. */
export const getMyAccess = cache(async (): Promise<MyAccess | null>);

/** Role slug for a user id (plain query, no cache) — session callback + cards. */
export async function getRoleSlug(userId: number): Promise<string | null>;
```
- `getMyAccess`: `auth()` → `Number(session.user.id)`; SELECT user row joined with `roles.slug`; NULL role or `isActive=false` → null; `slug === "super_admin"` → `{ userId, superAdmin: true, keys: new Set() }`; else union of rolePermissions'd keys and userPermissions'd keys into `keys` (Store as `Set<string>` of catalog keys).
- `export async function can(key: PermissionKey): Promise<boolean>` — `access.superAdmin \| access.keys.has(key)`; anonymous → false.

`src/lib/audit.ts`:
```ts
export type AuditInput = {
  action: string;            // e.g. "app.deleted", "auth.login", "permission.denied"
  entityType: string;        // "app" | "category" | "developer" | "metadata_type" | "metadata_option" | "submission" | "user" | "role" | "auth" | "permission"
  entityId?: string | number | null;
  details?: Record<string, unknown> | null;
  actorId?: number | null;   // REQUIRED at every call site that has it (actions/events); null = system
};
export async function logAudit(event: AuditInput): Promise<void>; // insert into audit_logs; all failures console.error'd, never thrown
```

`src/lib/admin-guard.ts`:
```ts
export const DENIED_MSG = "ليس لديك صلاحية تنفيذ هذا الإجراء";

export async function requireAdmin(); // UNCHANGED signature/behavior: session or redirect("/admin/login")

/** Guard for server actions. Unauthenticated → redirect("/admin/login") (same UX as
 * requireAdmin). Granted → returns userId (number). Denied-but-authenticated →
 * writes an audit row (action "permission.denied", entityType "permission",
 * details { key }, actorId userId) and returns null. Throws only the Next.js
 * redirect. */
export async function requirePermissionOrNull(key: PermissionKey): Promise<number | null>;
```
- Import cycle guard: `admin-guard.ts` imports `permissions.ts` + `audit.ts`; neither imports `admin-guard.ts`.

- [ ] **Step 1: Write failing tests.**
  - `tests/permissions.test.ts` (uses the auth-mock pattern from Global Constraints): run `seedRbac(testSql)` (Task 2) first; seed via a small local helper `seedUser(sql, { email, roleSlug, extras?: PermissionKey[], isActive?, id? })` (write it into `tests/helpers/rbac.ts` — insert/lookup user, assign role, optional `user_permissions` extras; hoisted-mock `authState.userId` to the seeded id). Assert: super admin user → `can("apps:delete")` true; staff user → reads true / `apps:write` false / `apps:delete` false; staff + `extras: ["apps:write"]` → `apps:write` true; `isActive:false` staff → `getMyAccess()` null; `authState.userId = null` → `can()` false.
  - `tests/audit.test.ts`: call `logAudit({ action: "test.event", entityType: "app", entityId: 7, details: { a: 1 }, actorId: actorUserId })` (seeded user id) → row present in `audit_logs` with fields as passed; `logAudit({ action: "system.event", entityType: "auth", actorId: null, entityId: null })` → row with NULLs; a forced FK violation (`actorId: 999_999_999`) → does not throw.

- [ ] **Step 2: Run tests to verify they fail** — `npm run test -- tests/permissions.test.ts tests/audit.test.ts` → FAIL (modules don't exist).

- [ ] **Step 3: Implement** the three modules per the exact contracts above (`requirePermissionOrNull` = `getMyAccess` + null-check + `logAudit` denied-row).

- [ ] **Step 4: Run tests to verify they pass** — both files → PASS. Then `npm run test` (whole suite) → only the known `isStaff` failures in auth-dependent suites remain (until Task 5).

- [ ] **Step 5: Commit** — `git add src/lib/permissions.ts src/lib/audit.ts src/lib/admin-guard.ts tests/permissions.test.ts tests/audit.test.ts tests/helpers/rbac.ts && git commit -m "RBAC - permission resolution, action guards, audit logger"`

---

### Task 4: Database sessions (adapter), events, authorize, proxy

**Files:**
- Modify: `package.json` (add `@auth/drizzle-adapter` — the only allowed new dependency)
- Modify: `src/lib/auth.ts` (full rewrite of config object)
- Modify: `src/proxy.ts` (admin branch: cookie-presence instead of `auth()`)
- Test: `e2e/admin-auth.spec.ts` (existing file must still pass; add 1 test)

**Interfaces:**
- Consumes: `roles`/`users` schema (Task 1), `logAudit` (Task 3), `emails`-free — nothing else changes for callers: `auth()`, `signIn`, `signOut`, `handlers`, `requireAdmin()` keep their shapes.
- Produces: database-strategy sessions (opaque `authjs.session-token` cookie backd by `sessions` row); `auth()` per node-runtime request resolves `sessions ⋈ users` via the adapter → **deleting a `sessions` row or setting `isActive=false` kills access on the next request**; `session.user` gains `role?: string` (display-only; real checks are always DB).

`src/lib/auth.ts` (exact contract):

```ts
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { accounts, sessions, users, verificationTokens } from "@/db/schema";
import { logAudit } from "@/lib/audit";
import { getRoleSlug } from "@/lib/permissions";

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: DrizzleAdapter(db, {
    usersTable: users, accountsTable: accounts,
    sessionsTable: sessions, verificationTokensTable: verificationTokens,
  }),
  session: { strategy: "database" },
  trustHost: true,          // unchanged
  pages: { signIn: "/admin/login" },
  events: {
    async signIn({ user }) {
      // update last_login_at + audit auth.login (actorId = Number(user.id)); swallow audit errors (logAudit already does)
    },
    async signOut(message) {
      // audit auth.logout; actorId = message.userId ? Number(message.userId) : null
    },
  },
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
      authorize: async (credentials) => {
        // unchanged trim/lowercase lookup, but JOIN roles.slug and SELECT isActive:
        // SELECT u.*, r.slug AS role_slug FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.email = $1
        // deny (return null) when: !user || !user.isActive || !user.role_slug — and audit
        //   auth.failed_login BEFORE returning (entityType "auth", entityId attempted
        //   email, actorId user?.id ?? null — never log password material).
        // bcrypt compare → deny equivalently on failure.
        // success → return { id: String(user.id), email: user.email, name: user.name }
      },
    }),
  ],
  callbacks: {
    async session({ session, user }) {
      (session.user as { id?: string }).id = String(user.id);
      const role = await getRoleSlug(Number(user.id));
      if (session.user) (session.user as { role?: string }).role = role ?? undefined;
      return session;
    },
  },
});
```
- Add module augmentation (needed for the `role` field):
```ts
declare module "next-auth" {
  interface Session { user?: DefaultSession["user"] & { id?: string; role?: string } }
}
```

`src/proxy.ts`: admin branch replaces `const session = await auth();` with a presence check — no DB call at proxy runtime:

```ts
const hasSessionCookie = [...req.cookies.keys()].some((k) => k.endsWith("authjs.session-token"));
// covers "authjs.session-token" and "__Secure-authjs.session-token"
if (!hasSessionCookie) return NextResponse.redirect(new URL("/admin/login", req.url));
```
`auth` import removed from `proxy.ts` (its remaining adapters don't need it).

- [ ] **Step 1: Install the adapter + reconcile shapes** — `npm i @auth/drizzle-adapter`; confirm the package's option names (`usersTable`/`accountsTable`/`sessionsTable`/`verificationTokensTable`) against its README/d.ts, and that `db/schema.ts`'s adapter tables match its exported `tables` (Task 1 copied from there — reconcile now if names differ, re-run `npm run db:push --force` + `db:push:test` after edits).

- [ ] **Step 2: Implement `src/lib/auth.ts` + `src/proxy.ts`** per the contracts above.

- [ ] **Step 3: Typecheck + unit suite** — `npx tsc --noEmit` clean; `npm run test` → the pre-existing suites back to PASS except any suite touching login fixtures (should be none).

- [ ] **Step 4: Manual login smoke on dev** — `npm run dev`; log in as the seeded super admin (`ADMIN_EMAIL`/`ADMIN_PASSWORD`) → lands on `/admin`; `sessions` row exists in DB; sign out → row deleted; log in again → works. (Playwright pop is Task 10; this manual step protects against adapter/environment surprises now.)

- [ ] **Step 5: e2e update** — in `e2e/admin-auth.spec.ts` add one test: after successful login, DELETE the user's `sessions` row via `postgres(process.env.DATABASE_URL!)(...what database url the e2e uses: process.env.DATABASE_URL of the dev/test server env)` then navigate to `/admin` → must land on `/admin/login` (real DB revocation through the adapter path). Existing two tests unchanged.

- [ ] **Step 6: Run e2e** — `npm run e2e` (builds standalone) → admin-auth spec PASSes (3 tests).

- [ ] **Step 7: Commit** — `git add package.json package-lock.json src/lib/auth.ts src/proxy.ts e2e/admin-auth.spec.ts && git commit -m "Auth - database sessions via Drizzle adapter, login/logout audit events, cookie-only proxy check"`

---

### Task 5: Guard + audit every admin-apps action

**Files:**
- Modify: `src/lib/actions/admin-apps.ts`
- Test: `tests/admin-apps-actions.test.ts`

**Interfaces:**
- Consumes: `requirePermissionOrNull`, `DENIED_MSG` (Task 3), `logAudit` (Task 3).
- Produces: `SaveAppResult` gains `| { ok: false; error: "permission"; message: string }` on the error union; deny shapes for other returns below (no other public shape changes).

Per-action changes (exact):

| Action | Replace `await requireAdmin()` with | Deny return | Audit on success |
|---|---|---|---|
| `saveApp` | `const granted = await requirePermissionOrNull("apps:write"); if (granted === null) return { ok: false, error: "permission", message: DENIED_MSG };` | as left | After the ok-outcome return site: `logAudit({ action: editId === undefined ? "app.created" : "app.updated", entityType: "app", entityId: id, details: { nameEn: data.nameEn, status: data.status }, actorId: granted })` |
| `deleteApp` | `…("apps:delete")…` | `{ ok: false, message: DENIED_MSG }` | `logAudit({ action: "app.deleted", entityType: "app", entityId: id, actorId: granted })` |
| `bulkSetApps` | `…("apps:write")…` | `{ ok: false }` | after the successful update return: `logAudit({ action: "app.bulk_updated", entityType: "app", entityId: null, details: { ids: cleanIds, status: wantStatus ? status : null, featured, affected: rows.length }, actorId: granted })` |
| `reindexAllEmbeddingsAction` | `…("apps:write")…` | extend `ReindexReport` in `src/lib/ai/reindex.ts` with `message?: string`; deny → `{ embedded: 0, skipped: 0, failed: 0, message: DENIED_MSG }` | `logAudit({ action: "app.reindexed", entityType: "app", entityId: null, details: { ...report }, actorId: granted })` |

Note: keep the existing `await requireAdmin()`-shaped early line OUT (delete it); requirePermissionOrNull handles the unauthenticated redirect itself.

- [ ] **Step 1: Update unit tests first (fail).** In `tests/admin-apps-actions.test.ts`: hoist the auth mock (Global Constraints pattern), seed super admin in `beforeAll` via `seedUser(sql, { email: "RBAC-super@local.test", roleSlug: "super_admin" })` (the helper from Task 3) and set `authState.userId` from its id; existing assertions must still hold (`npm run test -- tests/admin-apps-actions.test.ts` → currently FAIL on permission resolution because access comes out null — that's the failing state). Add one deny test: seed staff user (no extras), set `authState.userId` to its id, `await deleteApp(existingAppId)` → `{ ok: false, message: DENIED_MSG }` and an `audit_logs` row `action='permission.denied'` with the staff actor; reindex deny test same shape.

- [ ] **Step 2: Run** → new tests FAIL (actions still use requireAdmin), old tests FAIL (access null).

- [ ] **Step 3: Implement** the table above.

- [ ] **Step 4: Run tests** — `npm run test -- tests/admin-apps-actions.test.ts` → PASS (old suite restored via seeded super admin + new deny/audit tests).

- [ ] **Step 5: Commit** — `git add src/lib/actions/admin-apps.ts src/lib/ai/reindex.ts tests/admin-apps-actions.test.ts && git commit -m "RBAC - apps actions permission-gated and audit-logged"`

---

### Task 6: Guard + audit taxonomy and metadata actions

**Files:**
- Modify: `src/lib/actions/admin-taxonomy.ts`, `src/lib/actions/admin-metadata.ts`
- Test: `tests/admin-taxonomy-actions.test.ts`, `tests/admin-metadata-actions.test.ts` (names may already exist for these files — extend them using their real names; discover with `ls tests/`)

**Interfaces:**
- Consumes: Task 3 guards; Task 5's established pattern.
- Produces: `TaxonomyResult` (and the local `DeleteCategoryResult`/`DeleteDeveloperResult`/metadata equivalents) gain `error: "permission"` in the union where a union exists; `DeleteCategoryResult`-shaped denies return `{ ok: false }`.

Same mechanics as Task 5 (one guard+audit per action):

| File | Action(s) | Permission | Deny shape | Success audit (entityType) |
|---|---|---|---|---|
| admin-taxonomy.ts | `saveCategory` | `categories:write` | `{ ok:false, error:"permission", message: DENIED_MSG }` | `category.created/updated` (entityId, details `{ nameEn }`) |
| | `deleteCategory` | `categories:delete` | `{ ok:false }` | `category.deleted` |
| | `saveDeveloper` | `developers:write` | taxonomy union w/ permission | `developer.created/updated` |
| | `deleteDeveloper` | `developers:delete` | `{ ok:false, message: DENIED_MSG }` | `developer.deleted` |
| admin-metadata.ts | `saveMetadataType` / `saveMetadataOption` | `metadata:write` | taxonomy union w/ permission | `metadata_type.created/updated`, `metadata_option.created/updated` (details `{ name }` for types, `{ value }` for options) |
| | `deleteMetadataType` / `deleteMetadataOption` | `metadata:delete` | `{ ok:false, message: DENIED_MSG }` (matching each file's existing delete union) | `metadata_type.deleted`, `metadata_option.deleted` (entityId = the option's parent typeId? — use the option's own id; check the action's own id param) |

- [ ] 1. Extend/verify the test files' auth-mock + seed helpers mirroring Task 5 (super admin restores old behavior; add deny + denied-audit + success-audit assertions for `deleteDeveloper` and `saveCategory`).
- [ ] 2. Run → FAIL.
- [ ] 3. Implement guards + audits per the table.
- [ ] 4. Run both test files → PASS; `npm run test` full suite green.
- [ ] 5. Commit — `git commit -m "RBAC - taxonomy and metadata actions permission-gated and audit-logged"`

---

### Task 7: Guard + audit submission review actions

**Files:**
- Modify: `src/lib/actions/admin-submissions.ts`
- Test: existing submissions action test file (discover with `ls tests/`; extend it)

**Interfaces:**
- `adminUserId(session)` helper (line ~40) becomes dead — actions take the granted userId from the guard. Every `submission_status_logs` `changedById: adminUserId(session)` site switches to the granted userId.
- `ReviewResult` / `EditSubmissionResult` unions gain `| { ok: false; error: "permission"; message: string }`.

| Action | Permission | Success audit (entityType `"app_submission"…` use `"submission"`) |
|---|---|---|
| `approveSubmission` | `submissions:review` | `submission.approved`, entityId id, details `{ appId: outcome.appId }` (when an app was created) |
| `rejectSubmission` | `submissions:review` | `submission.rejected`, details `{ }` |
| `requestInfo` | `submissions:review` | `submission.info_requested` |
| `markUnderReview` | `submissions:review` | `submission.under_review` |
| `markSubmissionPublished` | `submissions:review` | `submission.published`, details `{ appId }` |
| `editSubmission` | `submissions:review` | `submission.edited` |
| `saveAdminNotes` | `submissions:review` | `submission.notes_saved` |

All deny: `{ ok: false, error: "permission", message: DENIED_MSG }`.

- [ ] 1. Update the test suite per the Task 5 pattern (super admin seeds restore old assertions; add deny + denied-audit + one success-audit assertion, e.g. approveSubmission writes both `submission_status_logs` row **and** `audit_logs` `submission.approved` row with the same actor).
- [ ] 2. Run → FAIL.
- [ ] 3. Implement guards + audits; delete the `adminUserId(session)` helper; keep `requireAdmin` import removed.
- [ ] 4. Run suite → PASS.
- [ ] 5. Commit — `git commit -m "RBAC - submission review actions permission-gated and audit-logged"`

---

### Task 8: User & role management actions (+ self-lockout guards)

**Files:**
- Modify: `src/lib/validation/admin.ts` (append schemas)
- Create: `src/lib/repo/admin-users.ts`, `src/lib/repo/admin-roles.ts`
- Create: `src/lib/actions/admin-users.ts`, `src/lib/actions/admin-roles.ts`
- Test: `tests/admin-users-actions.test.ts`, `tests/admin-roles-actions.test.ts`

**Interfaces:**

Validation (append to `src/lib/validation/admin.ts`):
```ts
export const createUserSchema = z.object({
  email: z.string().trim().toLowerCase().email("البريد الإلكتروني غير صالح"),
  name: z.string().trim().min(1, "الاسم مطلوب"),
  password: z.string().min(8, "كلمة المرور 8 أحرف فأكثر"),
  roleSlug: z.enum(["super_admin", "staff"]),
});
export const updateUserSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().trim().min(1).optional(),
  password: z.string().min(8).optional(),        // reset
  roleSlug: z.enum(["super_admin", "staff"]).optional(),
  isActive: z.boolean().optional(),
});
export const setUserPermissionsSchema = z.object({
  userId: z.number().int().positive(),
  granted: z.array(z.string()),                  // FULL replacement set; keys validated against catalog
});
export const createRoleSchema = z.object({
  slug: z.string().regex(/^[a-z][a-z0-9_]*$/, "المعرّف غير صالح"),
  name: z.string().trim().min(1, "الاسم مطلوب"),
  description: z.string().default(""),
  keys: z.array(z.string()),                     // validated against catalog
});
export const updateRoleSchema = z.object({
  slug: z.string(),
  name: z.string().trim().min(1).optional(),
  description: z.string().optional(),
  keys: z.array(z.string()),                     // required: full replacement bundle
});
```

`src/lib/repo/admin-users.ts`:
```ts
export type AdminUserRow = { id, email, name, isActive, roleSlug, lastLoginAt };
export async function listAdminUsers(): Promise<AdminUserRow[]>           // join roles, order createdAt desc
export async function listRolesForPicker(): Promise<{ slug, name, isSystem }[]>
export async function getUserPermissions(userId): Promise<PermissionKey[]> // union rolePermissions + userPermissions (raw, for the editor form)
```

`src/lib/repo/admin-roles.ts`:
```ts
export type AdminRoleRow = { id, slug, name, description, isSystem, permissionKeys: PermissionKey[], userCount: number };
export async function listRolesWithCounts(): Promise<AdminRoleRow[]>
export async function getRolePermissions(slug): Promise<PermissionKey[]>
```

`src/lib/actions/admin-users.ts` (all guarded `requirePermissionOrNull("users:manage")`; all zod-parsed; TYPO CARE — deny: `error:"permission"` union each action declares):
```ts
export type AdminUsersResult = { ok: true; id?: number } | { ok: false; error: "validation" | "server" | "permission"; fieldErrors?; message? };
export async function createUser(input: unknown): Promise<AdminUsersResult>       // bcrypt cost 12; audit user.created (details { email, roleSlug })
export async function updateUser(input: unknown): Promise<AdminUsersResult>
/* Self-lockout + immutability rules (exact):
   - target.roleSlug === "super_admin" → reject role/isActive/permission changes with
     message "لا يمكن تعديل حساب مدير عام" (password reset and name edit allowed).
   - target.id === actorId && (isActive === false || roleChanged) → reject
     "لا يمكنك تعديل دورك أو إلغاء تنشيط حسابك".
   - target.id === actorId && target has users:manage/audit:read and the change would
     drop them → handled by the permission action below (same message family).
   - isActive false → DELETE sessions rows for the user (db.delete sessions where userId)
     and audit user.deactivated; true → audit user.reactivated.
   - roleSlug change → audit user.role_assigned (details { from, to }); if the TARGET
     had sessions, delete their sessions too (role change = instant re-scope).
   - password → audit user.password_reset (details { userId }) — NEVER the password.
*/
export async function setUserPermissions(input: unknown): Promise<AdminUsersResult>
/* validated keys ⊆ PERMISSION_KEYS; target super_admin → reject; target === actor and
   set would lose users:manage or audit:read → reject "لا يمكنك إزالة صلاحياتك الإدارية";
   full replace of user_permissions rows (delete+insert); audit user.permissions_changed
   (details { added, removed }); delete target's sessions (instant effect). */
```

`src/lib/actions/admin-roles.ts` (guarded `roles:manage`; result type mirrors `AdminUsersResult`):
```ts
export async function createRole(input: unknown): Promise<AdminRolesResult>       // audit role.created (details { slug, keys })
export async function updateRole(input: unknown): Promise<AdminRolesResult>       // REJECT isSystem slugs; audit role.permissions_changed (details { slug, added, removed })
export async function deleteRole(input): Promise<AdminRolesResult>                // slug only; REJECT isSystem and any role with userCount > 0
                                                                                  // (message "لا يمكن حذف دور مخصص للمستخدمين" / "دور النظام غير قابل للحذف"); audit role.deleted
```

- [ ] **Step 1: Write failing tests** — both files using the RBAC test harness: super admin actor recreates read flows; deny tests (staff actor `users:manage`-less), the three lockout rules (`updateUser`: self-deactivate rejected; super_admin-target role change rejected; `setUserPermissions`: self users:manage removal rejected), deactivate revokes sessions (`sessions` row for target disappears), role delete with member rejected, system role delete rejected. Exact assertion values follow the messages above.

- [ ] **Step 2: Run → FAIL** (modules missing).

- [ ] **Step 3: Implement** per contracts (zod schemas → repo holds queries → actions parse/guard/mutate/audit).

- [ ] **Step 4: Run → PASS**, full suite green.

- [ ] **Step 5: Commit** — `git commit -m "RBAC - user and role management actions with lockout and immutability guards"`

---

### Task 9: Admin UI — nav gating, pages, editors, audit viewer

**Files:**
- Create: `src/components/admin/not-allowed.tsx`, `src/components/admin/permission-checkboxes.tsx`, `src/components/admin/users-table.tsx` + `src/components/admin/user-editor.tsx`, `src/components/admin/roles-table.tsx` + `src/components/admin/role-editor.tsx`, `src/components/admin/audit-table.tsx`
- Create: `src/app/admin/users/page.tsx`, `src/app/admin/users/new/page.tsx`, `src/app/admin/users/[id]/page.tsx`, `src/app/admin/roles/page.tsx`, `src/app/admin/roles/[slug]/page.tsx`, `src/app/admin/audit/page.tsx`
- Modify: `src/components/admin/admin-nav.tsx` (+ its consumers in `src/app/admin/layout.tsx`), and gate the existing pages `src/app/admin/{apps,categories,developers,metadata,submissions,analytics}/page.tsx`
- Test: `e2e/rbac.spec.ts` is Task 10; here verify by typecheck + the full unit suite; page smoke comes from e2e.

**Interfaces:**
- Consumes: `can()` (Task 3), `PERMISSION_CATALOG` (Task 2), repos/actions from Task 8, `logAudit` sites from Tasks 5–7.
- Produces: page-level gates; nav; management UIs. Client editors call actions and surface `error === "permission"` with its message (same toast/inline pattern other admin forms use — locate one via `grep -r "error: \"server\"" src/components/admin` and mirror it).

**Page gating pattern** (every gated admin page, exactly):
```tsx
const userId = await requirePermissionOrNull("apps:read");   // unauthenticated → login redirect (inside guard)
if (userId === null) return <NotAllowedScreen />;
```
Gates: apps pages → `apps:read` (+ new/edit pages additionally `apps:write` and delete buttons `apps:delete` via `can()`), categories/developers/metadata analogous, submissions pages → `submissions:read` (review buttons gated by `can("submissions:review")`), analytics → `analytics:read`, `users` → `users:manage`, `roles` → `roles:manage`, `audit` → `audit:read`. Dashboard `/admin/page.tsx` stays visible to any active admin.

`not-allowed.tsx`: `<NotAllowedScreen />` — Arabic message "ليس لديك صلاحية الوصول إلى هذه الصفحة" + a link back to `/admin`; visually consistent with the admin card look (`bg-surface border-border rounded-app` utilities).

`admin-nav.tsx` changes: accept `can: Record<string, boolean>` prop; render `NAV_ITEMS` filtered by it (map: الطلبات → `submissions:read`, التطبيقات → `apps:read`, الفئات → `categories:read`, المطورون → `developers:read`, البيانات الوصفية → `metadata:read`, التحليلات → `analytics:read`); append an "الإدارة" section with two items gated individually: "المستخدمون" (`users:manage`, Users icon), "الأدوار" (`roles:manage`, Shield icon), "سجل العمليات" (`audit:read`, History icon) — import icons from `lucide-react`. `AdminMobileBar` takes the same prop. `src/app/admin/layout.tsx` computes the map in `AdminShellNav`/`AdminShellMobileBar` via `can()` per key (9 keys) and drops `getMetadataTypesNav()` output when `can("metadata:read")` is false (pass empty array).

`audit-table.tsx`: server-rendered table over repo data; filters via URL search params (`actor`, `group` one of the audit action prefixes, `from`, `to`) — follow the existing admin list-page pattern (`repo/admin.ts` listing pages for the exact filtering style); expandable row (`<details>`) shows `details` JSON pretty-printed.

Users page list shows `name?name:email`, email, role name, `is_active` badge, `lastLoginAt` (Arabic date). Editors (client islands) call `createUser`/`updateUser`/`setUserPermissions` and on success `router.refresh()`/redirect — mirror the existing `taxonomy-editor` component structure. Permission grids group by `PERMISSION_CATALOG` group names (Arabic group labels: التطبيقات/الفئات/المطورون/البيانات الوصفية/الطلبات/التحليلات/الإدارة) with individual `nameAr` labels.

- [ ] 1. Implement `not-allowed.tsx` + page gates + nav changes. `npx tsc --noEmit` clean.
- [ ] 2. Implement Users pages + editors. Smoke: dev server, super admin creates a staff user via UI; staff user login shows no إدارة section and (via no extras) write buttons hidden on apps page.
- [ ] 3. Implement Roles pages + editor (toggle any non-system role's bundle; verify a staff user bound to that role gains the keys on next request — no re-login).
- [ ] 4. Implement Audit page with filters; smoke: perform an app delete as super admin, see the row.
- [ ] 5. `npm run test` (unit suite unaffected) + `npx tsc --noEmit` + `npm run lint` clean.
- [ ] 6. Commit — `git commit -m "RBAC - admin management UI (users, roles, audit) with nav and page gating"`

---

### Task 10: E2E — full RBAC cycle + revocation + final verification

**Files:**
- Create: `e2e/rbac.spec.ts`
- Modify: `e2e/admin-auth.spec.ts` (add tamper-cookie test)
- Test: whole repo verification.

**Interfaces:** consumes everything above; no new production interfaces.

`e2e/rbac.spec.ts` (one test, sequential narrative — Arabic labels via `getByRole`/`getByText`, matching existing spec style):

1. Super admin logs in (`ADMIN_EMAIL` env/dev defaults). Users page → create staff `RBAC-staff@local.test` / `Staff-RBAC-123` / role staff / close the form.
2. Logout; staff logs in: assert nav shows الطلبات/التطبيقات but NOT الإدارة items; `/admin/users` renders `<NotAllowedScreen>` text; apps page renders with **no** create/delete affordances.
3. Log in as super admin → edit the staff user: grant `apps:delete` in the permissions grid → save.
4. Staff (already logged out by step-flow: re-login) — apps list now shows the delete action for the app created in step 5. To have a deletable target: super admin first creates a minimal app via the new-app form (unique `nameEn` prefixed `TB-e2e-`), then staff deletes it via UI confirm → app gone from list.
5. Super admin opens `/admin/audit`, filters by actor = staff email → row `app.deleted` visible with actor staff; expand details.
6. Super admin deactivates the staff user (Users page, confirm). Staff (logged-out cookies reused) navigates to `/admin` → redirected to `/admin/login`. Re-login attempt → refused (authorize requires isActive) — assert stays on login with the page's error state visible.

`e2e/admin-auth.spec.ts` addition: while logged in, **tamper** the `authjs.session-token` cookie value → navigating `/admin` must land on `/admin/login` (proxy's cookie-only check passes; node guards reject) — pins Review Focus #4.

- [ ] 1. Write `e2e/rbac.spec.ts` + the tamper test.
- [ ] 2. `npm run e2e` → all specs PASS (public/admin/rbac/auth).
- [ ] 3. Full verification: `npx tsc --noEmit` clean; `npm run lint` clean; `npm run test` green; `npm run db:seed` idempotent end-to-end on dev DB.
- [ ] 4. Commit — `git commit -m "E2E - RBAC cycle, revocation, tampered-cookie guard coverage"`

---

## Out of scope (from spec §2/§15 — do not implement here)

- Retiring the shared account (`users` deactivate click when ops decides — no code).
- Self-service password change; email-reset flows; retention jobs; IP/UA enrichment; CASL/Casbin; row-level rules; deny permits; `x-admin-key` changes.
