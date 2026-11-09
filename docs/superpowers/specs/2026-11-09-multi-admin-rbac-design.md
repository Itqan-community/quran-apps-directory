# Design: Multi-Admin RBAC — Individual Accounts, Roles, Granular Permissions, Audit Trail

Date: 2026-11-09
Status: Approved (brainstorming complete), pending implementation plan
Path: Architectural (new subsystems: RBAC, session model change, audit logging, admin user/role management)

## 1. Problem & Goal

Today the entire admin panel runs on **one shared staff account** (seeded from
`ADMIN_EMAIL`/`ADMIN_PASSWORD`). Consequences:

1. **Zero attribution.** Nothing in the data says who created, edited, or deleted
   an app/category/developer/metadata record. The only attribution that exists is
   the submission lifecycle (`reviewed_by_id`, `submission_status_logs.changed_by_id`)
   — and even that only covers submissions.
2. **All-or-nothing access.** Every staff member can do everything, including
   destructive deletes and (once it exists) user management.
3. **Accountability risk grows** as the team grows; the shared account must be
   retired ("eliminated later").

**Goal:** individual admin accounts with two tier roles (**super admin**, **staff**)
plus **granular, additive per-user permission toggles** on top of a role bundle,
full **audit trail** of every admin action attributed to a named account, and
**instant revocation** (disable an account or change its permissions → effective
on the next request).

**Success criteria:**

- A super admin can create staff accounts from the admin panel, assign a role,
  toggle individual permissions, reset passwords, and deactivate/reactivate.
- A deactivated account loses access on its very next request (no re-authorization
  race); reactivation restores it.
- Every admin mutation (apps, categories, developers, metadata, submissions,
  user/role management) and every login event is recorded in an audit log with
  actor, action, entity, and details — browsable/filterable in the admin panel.
- The existing shared account migrates zero-touch to become the first
  **super admin**; it remains fully usable until deliberately retired via the
  new Users page.
- Existing e2e/near-seed flows keep working (`ADMIN_EMAIL`/`ADMIN_PASSWORD`
  still bootstrap the first super admin for dev/e2e/new environments).

## 2. Non-Goals

- **No deny-permissions.** `user_permissions` is purely additive grants on top of
  the role bundle; no per-user "deny" overrides and no deny rules anywhere.
- **No row-level/ownership scoping** ("only the creator can edit this app",
  region/developer scoping). Not on the roadmap; ruled out of scope.
- **No CASL/Casbin.** Explicitly rejected (see Decisions D4): flat permission
  matrix, zero authz dependencies, plain TypeScript checks.
- **No self-service password change** in v1 — the super admin resets passwords
  from the Users page. (Revisit if staff turnover makes this painful.)
- **No new public/REST API.** Admin remains server-actions-only; auth route
  handlers stay limited to Auth.js. The `x-admin-key` upload-script path is
  **unchanged** (automation, not a human account; its removal is a separate
  future decision).
- **No changes to public site flows** or to the submission status log
  (`submission_status_logs` stays as the richer submission-specific trail;
  the global audit log complements it rather than replacing it).
- **No audit retention/pruning job** in v1 (small team, low volume).
- **No roles invented at runtime beyond UI-created ones** — the *permission
  catalog* itself stays code-seeded and is shown read-only in the UI.
- **No permission assignment UI for `super_admin` role** — the `super_admin`
  system role is immutable (implicit "all permissions"); only `staff` and
  future UI-created roles have editable bundles.

## 3. Current State (verified)

- **Auth: Auth.js v5 beta** (`next-auth@^5.0.0-beta.32`), credentials provider
  only, **JWT session strategy**. Whole config: `src/lib/auth.ts` (~48 lines) —
  `session.strategy: "jwt"`, `trustHost: true`, `pages.signIn: "/admin/login"`.
  `authorize()` bcrypt-checks against `users.password_hash` and requires
  `users.is_staff === true` — **the only authorization check in the codebase**.
  JWT/session callbacks carry only `id`/`email`/`name`.
- **Gate files:** `src/lib/admin-guard.ts` (`requireAdmin()` = `auth()` + redirect
  to `/admin/login` when no session), `src/proxy.ts` (Next 16 proxy file;
  redirects anonymous `/admin/*` traffic; matcher excludes `api`, `upload`,
  `files`, health, sentry, `_next`), and per-action re-checks in every server
  action (defense in depth already exists).
- **Mutations all funnel through server actions** (no public REST):
  `src/lib/actions/admin-apps.ts` (`saveApp`, `deleteApp`, `bulkSetApps`,
  `reindexAllEmbeddingsAction`), `admin-taxonomy.ts` (category/developer
  save+delete), `admin-metadata.ts` (metadata type/option save+delete),
  `admin-submissions.ts` (approve/reject/request-info/under-review/published/
  edit/notes).
- **DB:** Postgres 16 + Drizzle (`db/schema.ts`, single-file `pgTable`
  declarations; `drizzle.config.ts` uses `db:push --force` — **no SQL
  migration files exist**). `users` table: `id`, `email` unique,
  `password_hash`, `name`, `is_staff`, timestamps.
- **Existing audit-ish data:** `submission_status_logs` (writes at every
  submission transition via 6 insert sites in `admin-submissions.ts` + public
  `submissions.ts`) and `app_submissions.reviewed_by_id`. Nothing for apps,
  taxonomy, or metadata.
- **Seed:** `db/seed.ts` → `seedAdmin()` upserts exactly one staff user from
  `ADMIN_EMAIL`+`ADMIN_PASSWORD` (bcrypt cost 12, `ON CONFLICT (email) DO
  NOTHING`). Auth/user rows are deliberately NOT cloned from prod.
- **Tests:** vitest (`tests/schema.test.ts`, `tests/upload-auth.test.ts`,
  `tests/admin-apps-actions.test.ts`, …, fixture-based, sequential) and
  Playwright `e2e/admin-auth.spec.ts` (relies on the seeded admin login),
  `admin.spec.ts`, `public.spec.ts`.
- **Env:** `AUTH_SECRET`, `AUTH_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`,
  `ADMIN_API_KEY` (`.env.example`, `.env.local`, `.env.prod.example`,
  `docker-compose.prod.yml`). e2e defaults `admin@local.dev`/`admin123`.
- **UI:** Arabic-only admin (bare `/admin`, outside next-intl locale routing),
  hand-rolled Tailwind components under `src/components/admin/*`, lucide icons,
  zod validation in `src/lib/validation/admin.ts`.
- **Gotcha:** JWT sessions cannot be revoked server-side — root cause for
  choosing database sessions below. Next 16 `proxy.ts` runs in an edge-like
  runtime where the Drizzle/postgres driver is unavailable → runtime-layer
  checks must stay in node (pages/actions), which matches the existing
  defense-in-depth layout.

## 4. Decisions

| #   | Decision | Choice |
|-----|----------|--------|
| D1  | Permission model | **Role defines a default bundle; super admin toggles individual permissions per user** (additive; no deny) |
| D2  | Session strategy | **Auth.js database sessions** (Drizzle adapter) — revocation is instant; JWT retired |
| D3  | RBAC storage | **Full relational tables** (`roles`, `permissions`, `role_permissions`, `user_permissions`) editable via admin UI — chosen over code-only catalog enums |
| D4  | Enforcement library | **Plain TypeScript checks** (`requirePermission` / `can`), zero dependencies. CASL rejected (flat rules only, serialization ceremony, would add αβ layer over same data); Casbin rejected (separate policy store fights the relational design, no first-party Drizzle adapter, capability mismatch) |
| D5  | Audit scope | **All admin mutations + user/role-mgmt actions + `auth.login`/`auth.logout`/`auth.failed_login`/`permission.denied`**. Existing `submission_status_logs` unchanged alongside |
| D6  | User management | **Full super-admin UI**: create, edit, reset password, assign role, toggle permissions, deactivate/reactivate |
| D7  | Script path | `x-admin-key` on `/upload` unchanged |
| D8  | Migration | Existing shared account (`ADMIN_EMAIL`) → first **super admin**; retirement happens later manually via Users page |
| D9  | First super admin | Created by `seedRbac()` from env (as today); subsequent super admins created only through the Users page |
| D10 | Super admin checks | `super_admin` role shortcut: implicit **all permissions**, no `role_permissions` rows evaluated |

## 5. Permission Catalog

Seeded into `permissions` (code-defined list, versioned with the repo; new
permissions require a catalog edit + seed, not a UI action).

| Group        | Key                  | Arabic name (seed)      | Grants |
|--------------|----------------------|--------------------------|--------|
| Apps         | `apps:read`          | عرض التطبيقات            | List/view any app, admin app pages |
| Apps         | `apps:write`         | إدارة التطبيقات          | Create/edit/bulk-update apps; embeddings reindex |
| Apps         | `apps:delete`        | حذف التطبيقات            | Delete apps |
| Categories   | `categories:read`    | عرض التصنيفات            | List/view categories |
| Categories   | `categories:write`   | إدارة التصنيفات          | Create/edit categories |
| Categories   | `categories:delete`  | حذف التصنيفات            | Delete categories |
| Developers   | `developers:read`    | عرض المطورين             | List/view developers |
| Developers   | `developers:write`   | إدارة المطورين           | Create/edit developers |
| Developers   | `developers:delete`  | حذف المطورين             | Delete developers |
| Metadata     | `metadata:read`      | إظهار بيانات وصفية       | List/view metadata types/options |
| Metadata     | `metadata:write`     | إدارة البيانات الوصفية   | Create/edit metadata types/options |
| Metadata     | `metadata:delete`    | حذف البيانات الوصفية     | Delete metadata types/options |
| Submissions  | `submissions:read`   | عرض الطلبات              | View submissions list/detail |
| Submissions  | `submissions:review` | مراجعة الطلبات           | approve/reject/request-info/under-review/published/edit/notes |
| Analytics    | `analytics:read`     | عرض التحليلات            | Analytics page |
| Administration | `users:manage`     | إدارة المستخدمين         | Users page + all user actions |
| Administration | `roles:manage`     | إدارة الأدوار            | Roles page + role bundle editing |
| Administration | `audit:read`       | عرض سجل العمليات         | Audit page |

(Arabic copy is a seed-pass draft; final wording at implementation.)

**Default bundles:**

- `super_admin` (system, immutable): **all of the above**, enforced by a
  `"*"` shortcut in permission resolution — no per-row dependency.
- `staff` (system, bundle editable by super admin): the read-only set —
  `apps:read`, `categories:read`, `developers:read`, `metadata:read`,
  `submissions:read`, `analytics:read`. Writes/deletes/review are toggled
  per user or per role by the super admin.
- Any **UI-created role**: starts empty; bundle fully editable.

**Dashboard** (`/admin` itself) requires any active admin session — read-only
aggregate numbers; no action links beyond what `can()` permits.

## 6. Data Model

New/changed tables in `db/schema.ts` (shipped via existing `db:push --force`
workflow):

```ts
roles
  id          serial pk
  name        text unique not null            // human name, shown in UI
  slug        text unique not null            // "super_admin" | "staff" | UI-created
  description text
  isSystem    boolean default false not null  // system roles: immutable
  createdAt / updatedAt                       // timestamps pattern as everywhere

permissions
  id        serial pk
  key       text unique not null            // e.g. "apps:delete"
  group     text not null                   // Apps | Categories | ... (UI grouping)
  nameAr    text not null                   // display copy
  nameEn    text not null                   // seed/audit reference

role_permissions
  roleId      integer fk -> roles(id) not null (cascade)
  permissionId integer fk -> permissions(id) not null (cascade)
  (roleId, permissionId) composite pk

user_permissions                              // ADDITIVE grants on top of the role
  userId       integer fk -> users(id) not null (cascade)
  permissionId integer fk -> permissions(id) not null (cascade)
  (userId, permissionId) composite pk

users (changed)
  + roleId    integer fk -> roles(id) not null   // replaces is_staff
  + isActive  boolean default true not null
  + lastLoginAt timestamp nullable              // set on auth.signIn event
  − is_staff  (dropped)
  rest unchanged (email unique, password_hash, name, timestamps)

sessions / accounts / verification_tokens     // Auth.js Drizzle-adapter shape
  // standard adapter columns (sessionToken pk + userId + expiresIn / accountId etc.)

audit_logs
  id          bigserial pk
  actorId     integer fk -> users(id) nullable  // null = system-originated event
  action      text not null                    // e.g. "app.deleted", "auth.login"
  entityType  text                               // "app" | "category" | "user" | "auth" | ...
  entityId    text nullable                     // string-form id (bulk-safe)
  details     jsonb                             // compact diff / affected-ids / note
  createdAt   timestamp default now not null
  indexes: (actorId), (action), (createdAt)
```

Notes:

- `role`/`permission` FKs cascade — deleting a UI-created role or catalog row
  can't orphan bundles.
- `permissions.key` stays the stable programmatic identifier everywhere
  (catalog source of truth is code; DB rows are the deployable projection).
- No soft-delete concept is introduced anywhere; deactivate is the reversal
  mechanism for accounts.

## 7. Enforcement

New module **`src/lib/permissions.ts`**:

- `getEffectivePermissions(userId)`: for a `super_admin` returns `"*"`
  (all-allowed); otherwise returns the union of
  `role_permissions[role] ∪ user_permissions[user]`. Wrapped in React `cache()`
  so a page/action touching it repeatedly costs one query-set per request.
- `requirePermission(key)`: calls the existing `requireAdmin()`, resolves the
  session user, checks `isActive`, then checks the permission key against
  effective grants. On failure: throws a `PermissionError` → surfaced by
  existing action-error handling as a friendly Arabic message, and writes an
  `audit_logs` row with action `permission.denied` (actor, attempted key,
  page/action context).
- `can(key)`: same check without throwing — for UI gating (nav links,
  affordances on pages, hiding buttons).

**Server actions mapping** (each swaps its `requireAdmin()` import for
`requirePermission(...)`):

| Action(s) | Required permission |
|---|---|
| `saveApp`, `bulkSetApps`, `reindexAllEmbeddingsAction` | `apps:write` |
| `deleteApp` | `apps:delete` |
| `saveCategory` / `deleteCategory` | `categories:write` / `categories:delete` |
| `saveDeveloper` / `deleteDeveloper` | `developers:write` / `developers:delete` |
| `saveMetadataType`, `saveMetadataOption` / deletes | `metadata:write` / `metadata:delete` |
| `approveSubmission`, `rejectSubmission`, `requestInfo`, `markUnderReview`, `markSubmissionPublished`, `editSubmission`, `saveAdminNotes` | `submissions:review` |
| new `admin-users.ts` actions | `users:manage` |
| new `admin-roles.ts` actions | `roles:manage` |
| audit page (read-only) | `audit:read` |

**Admin pages** call `can()` to render nav + page affordances per user
(read-only pages need their `*:read` key; list/detail pages hide or disable
buttons the user can't use). Public site and login/logout flows unchanged.

**Runtime layers stay as-is:** `src/proxy.ts` keeps doing cookie-presence
redirects only (edge runtime can't run the Drizzle driver; unchanged behavior);
real checks always in node-runtime pages/actions — the existing
defense-in-depth layout, now permission-aware.

## 8. Sessions (Auth.js, database-backed)

`src/lib/auth.ts` changes:

- **Adapter**: Auth.js Drizzle adapter (`@auth/drizzle-adapter`) against
  `sessions`/`accounts`/`verification_tokens`; `session.strategy` → `"database"`.
  Cookie shape becomes an opaque session token backed by a `sessions` row.
- **`authorize()`**: bcrypt check as today, then accept when the user has an
  active role **and `is_active`**. On failure, write `auth.failed_login` audit
  row (email attempted — no password ever logged) and return `null` as today.
  Deactivated/inactive users cannot obtain new sessions.
- **Callbacks**: the `jwt` callback is effectively dead under the database
  strategy; the session record carries `id`, `name`, `email`, and `role`
  (display-only — real authorization always re-reads the DB, so role and
  permission edits apply on the next request with no re-login).
- **Events**: `signIn` → update `users.last_login_at`, write `auth.login`;
  `signOut` → write `auth.logout`.
- **`trustHost`**, `AUTH_SECRET`, `AUTH_URL`, sign-in page path all unchanged.

**Revocation semantics:**

- Deactivate user → delete that user's `sessions` rows (immediate lockout) and
  future `authorize()` refuses them.
- Permission/role edit → nothing to revoke; checks re-read the DB per request.
- Delete user (v1: not offered; deactivate only) — N/A.

## 9. Migration & Seeding

Same workflow as every schema change in this repo: `db/schema.ts` edit +
`npm run db:push --force` (no SQL migration files exist in this repo's
convention), then seed.

- **`db/seed.ts`** gains `seedRbac()` (idempotent, `ON CONFLICT`-based):
  1. upsert the 18-catalog permission rows,
  2. upsert `super_admin` + `staff` system roles (`isSystem: true`),
  3. upsert `role_permissions`: `super_admin` → explicit full-row bundle
     (documented, though checks use the `"*"` shortcut), `staff` → the
     read-only default bundle (§5),
  4. bootstrap first account exactly as today (env email/password → bcrypt),
     then **assign `super_admin` role** (`ON CONFLICT` on email, only linking
     role if the user was newly created or has none — keeps re-seeds from
     demoting an existing super admin).
- **`is_staff` drop**: `authorize()` and `seedAdmin()` were its only readers;
  both updated in the same change. `db:push` drops the column (verified
  intentional destructive push).
- **Login-by-env remains the dev/e2e bootstrap path**; production operators
  create further super admins via the Users page (D9). The `docker-compose.prod.yml`
  / `.env.prod.example` story stays as-is (no new required env vars).
- **`x-admin-key` upload path untouched** (§2).

## 10. Audit Trail

**`src/lib/audit.ts`** — `logAudit({ action, entityType, entityId, details })`;
called **after** a successful mutation, inside the same server action that
performed it (joining the action's transaction when one is open — audit
failure is logged but must never fail the business mutation). `actorId` is
always resolved **from the server session** — never from client input.

**Captured events:**

| action | when | details |
|---|---|---|
| `app.created` / `app.updated` / `app.deleted` / `app.bulk_updated` | `admin-apps.ts` | compact field diff for single; `{ ids: [...] }` for bulk (one row per bulk op, not per app) |
| `category.created/updated/deleted`, `developer.*`, `metadata_type.*`, `metadata_option.*` | `admin-taxonomy.ts`, `admin-metadata.ts` | compact diff |
| `submission.approved / rejected / info_requested / under_review / published / edited / notes_saved` | `admin-submissions.ts` | compact diff; `submission_status_logs` row continues to be written alongside (richer, submission-specific) |
| `user.created / updated / role_assigned / permissions_changed / password_reset / deactivated / reactivated` | `admin-users.ts` | what changed (never passwords/hashes) |
| `role.created / role_permissions_changed / role_deleted` | `admin-roles.ts` | bundle before/after |
| `auth.login` / `auth.logout` / `auth.failed_login` | Auth.js events / `authorize` | `failed_login` carries attempted email |
| `permission.denied` | `requirePermission` | attempted key + page/action |

**Viewer:** `/admin/audit` (gated `audit:read`) — table with filters
(actor, action group, date range), expandable rows for `details` jsonb.
Arabic-only, styled like the existing admin tables. No retention job (§2).

## 11. Admin UI

New "Administration" section in the existing admin nav (Arabic, RTL,
existing Tailwind patterns, hand-rolled `src/components/admin/*` components):

- **Users page** (`/admin/users`, `users:manage`):
  - list: name, email, role, `is_active` badge, `last_login_at`.
  - create: name/email/password(role defaults to `staff`).
  - edit: reset password, change role, toggle individual permissions via
    grouped checkbox editor mirroring the catalog groups (§5), activate/
    deactivate (confirm dialog states the immediate effect).
  - self-protection rules: cannot deactivate yourself; cannot remove your own
    `users:manage`/`audit:read`; a super admin account's role and permission
    list are locked from editing (the role itself is immutable); password
    reset is allowed for any account.
- **Roles page** (`/admin/roles`, `roles:manage`):
  - list of roles; edit any non-system role's permission bundle (same grouped
    checkbox editor); create new roles; delete only non-system roles that have
    **zero users** (otherwise list assigned users and block with message).
  - `super_admin` row displayed as locked/immutable.
- **Audit page** (`/admin/audit`, `audit:read`) — §10.

Login page unchanged; after sign-in everybody lands on `/admin` dashboard, and
nav shows only what the user `can()` do.

## 12. Testing

Vitest (existing fixture-based style, `tests/*.test.ts`):

- `permissions.test.ts`: effective-permission logic — super_admin shortcut;
  `role ∪ user_permissions` union; inactive user; resolution is per-request
  via React `cache()` (no cross-request permission cache exists, so no
  invalidation hooks are needed); `can`/`requirePermission` throw/succeed
  behavior.
- `audit.test.ts`: `logAudit` row shape, actor from session, failed_login
  content (no password material), `permission.denied` write path.
- existing `admin-apps-actions.test.ts`, `admin-submissions*`, taxonomy/
  metadata tests: updated to the new guards (fixtures gain role + permissions),
  asserting both success paths and denial paths.
- `schema.test.ts`: new tables/FKs.
- seed test/config: `seedRbac()` idempotency (re-run = no dup rows, no role
  downgrade of existing super admin).

Playwright (`e2e/`):

- `admin-auth.spec.ts`: keep flow but against **database sessions** (cookie
  shape changes; logout clears `sessions` row).
- new `rbac.spec.ts`: super admin logs in → creates a staff user with limited
  permissions → staff logs in → limited nav visible-only-appropriate, denied
  action blocked with a friendly Arabic message → super admin sees the
  corresponding entries in the audit page → deactivate staff → staff's next
  request hits login redirect (revocation).

## 13. Files Touched (expected)

- `db/schema.ts` — roles/permissions/role_permissions/user_permissions,
  users gains `role_id`/`is_active`/`last_login_at` & drops `is_staff`,
  sessions/accounts/verification_tokens, audit_logs.
- `db/seed.ts` — `seedRbac()` (idempotent), first-super-admin bootstrap.
- `src/lib/auth.ts` — adapter, database sessions, callbacks, events.
- `src/lib/permissions.ts` (new) + `src/lib/admin-guard.ts` — permission
  resolution, `requirePermission`, `can` (guard file becomes permission-aware).
- `src/lib/audit.ts` (new) — `logAudit` + captured-event helpers.
- `src/lib/actions/admin-{apps,taxonomy,metadata,submissions}.ts` — guards +
  audit calls.
- `src/lib/actions/admin-users.ts`, `admin-roles.ts` (new) + their zod
  validation additions (`src/lib/validation/admin.ts` or new file).
- `src/lib/repo/` — `admin-users.ts`, `admin-roles.ts`, `audit.ts` (new query
  modules, following `repo/admin.ts` pattern).
- `src/components/admin/` — `users-table.tsx`, `user-editor.tsx`,
  `role-editor.tsx` (grouped permission checkboxes), `audit-table.tsx` (new).
- `src/app/admin/users/{page,new/[id],id}` / `roles/{page,[id]}` /
  `audit/page.tsx` (new routes) + nav updates in the admin layout.
- e2e + tests per §12; `.env.example` unchanged (no new required vars).

## 14. Risks & Mitigations

- **`db:push --force` drops `is_staff`** — intentional; no other readers;
  verify with `npm run typecheck` + full test suite before/after. Deployment
  sequence (push → seed → deploy) documented in the plan.
- **Auth.js v5 beta + Next 16 + database sessions** — adapter interplay is the
  least-battle-tested piece; validate session flow (login, logout, revoked
  session cookie reuse → login redirect) early in implementation, before
  building UI on top.
- **Cookie/session invalidation on deploy** — switch to database sessions
  voids old JWT cookies; every admin simply re-logs-in once. Acceptable and
  communicated.
- **Audit volume** — low for current team size; no retention job; single-row
  bulk entries prevent delete-storm flooding.
- **Audit-write reliability** — in v1, `logAudit` is called after a successful
  mutation inside the same server action (joining the action's transaction
  where one is already open); an audit-write failure is logged but must never
  roll back or block the business mutation. This is the documented trade-off
  of the trail being advisory in v1 — revisit atomicity once call sites
  stabilize.
- **Permission resolution cost** — one query-set per request behind React
  `cache()`; indexes on `role_permissions`/`user_permissions` composite PKs;
  negligible for admin traffic scale.
- **Self-lockout** — the "cannot remove own grants / deactivate self" rules
  (§11) prevent a lone super admin from locking themselves out; recovery path
  (env bootstrap) remains documented.

## 15. Explicitly Deferred

- Removing the shared account itself ("eliminate later") — now a `users:manage`
  click (deactivate) whenever ops is ready; no code change needed for it.
- Self-service password change/overflow email flows.
- Row-level/ownership conditions, deny rules, CASL/Casbin.
- Audit retention/pruning, audit export, IP/UA enrichment beyond request
  context availability.
- Roles beyond super_admin/staff as runtime-created entities (the schema and
  UI already support them; only seeding defines the two today).
