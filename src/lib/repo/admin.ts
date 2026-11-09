import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { getTableColumns } from "drizzle-orm";
import { db } from "@/db";
import {
  appMetadataValues,
  apps,
  appScreenshots,
  appSubmissions,
  appSubmissionsCategories,
  appsCategories,
  categories,
  developers,
  metadataOptions,
  metadataTypes,
  submissionStatusLogs,
  users,
} from "@/db/schema";
import type { apps as appsTable } from "@/db/schema";
import type { AppListItem } from "./apps-rows";
import { getAppListRows, parsePageParams } from "./apps-rows";

export type AdminAppsFilters = {
  search?: string;
  status?: string;
  featured?: boolean;
  platform?: string;
  developerId?: number;
  page?: number;
  pageSize?: number;
};

/** Admin app listing: status "all" (default) disables the filter, newest first. */
export async function getAdminApps(
  f: AdminAppsFilters
): Promise<{ count: number; page: number; pageSize: number; results: AppListItem[] }> {
  const { count, results } = await getAppListRows({
    search: f.search,
    status: f.status ?? "all",
    featured: f.featured,
    platforms: f.platform ? [f.platform] : undefined,
    developerId: f.developerId,
    ordering: "created_at,desc",
    page: f.page,
    pageSize: f.pageSize,
  });
  const { page, pageSize } = parsePageParams(f);
  return { count, page, pageSize, results };
}

export type AdminSubmissionRow = {
  id: number;
  trackingId: string;
  status: string;
  appNameEn: string;
  appNameAr: string;
  submitterName: string;
  submitterEmail: string;
  appIconUrl: string | null;
  hasStoreLink: boolean;
  createdAt: Date;
  categories: { id: number; nameEn: string; nameAr: string }[];
};

export type AdminSubmissionsFilters = { status?: string; search?: string; page?: number };

const SUBMISSION_PAGE_SIZE = 25;

/** Escape LIKE metacharacters so user input is matched literally (pairs with ESCAPE '\' in SQL). */
function escapeLike(s: string) {
  return s.replace(/[%_\\]/g, "\\$&");
}

/** Admin review queue: newest first, one page at a time (pageSize fixed at 25). */
export async function getAdminSubmissions(
  f: AdminSubmissionsFilters
): Promise<{ count: number; page: number; results: AdminSubmissionRow[] }> {
  const page = Math.max(1, f.page ?? 1);

  const conds: SQL[] = [];
  if (f.status) conds.push(eq(appSubmissions.status, f.status));
  if (f.search) {
    const raw = `%${escapeLike(f.search.trim())}%`;
    conds.push(
      or(
        sql`${appSubmissions.trackingId} ILIKE ${raw} ESCAPE '\\'`,
        sql`${appSubmissions.appNameEn} ILIKE ${raw} ESCAPE '\\'`,
        sql`${appSubmissions.appNameAr} ILIKE ${raw} ESCAPE '\\'`,
        sql`${appSubmissions.submitterName} ILIKE ${raw} ESCAPE '\\'`,
        sql`${appSubmissions.submitterEmail} ILIKE ${raw} ESCAPE '\\'`
      )!
    );
  }
  const where = conds.length > 0 ? and(...conds) : undefined;

  const [{ total }] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(appSubmissions)
    .where(where);

  const rows = await db
    .select({
      id: appSubmissions.id,
      trackingId: appSubmissions.trackingId,
      status: appSubmissions.status,
      appNameEn: appSubmissions.appNameEn,
      appNameAr: appSubmissions.appNameAr,
      submitterName: appSubmissions.submitterName,
      submitterEmail: appSubmissions.submitterEmail,
      appIconUrl: appSubmissions.appIconUrl,
      googlePlayLink: appSubmissions.googlePlayLink,
      appStoreLink: appSubmissions.appStoreLink,
      appGalleryLink: appSubmissions.appGalleryLink,
      createdAt: appSubmissions.createdAt,
    })
    .from(appSubmissions)
    .where(where)
    .orderBy(desc(appSubmissions.createdAt), desc(appSubmissions.id))
    .limit(SUBMISSION_PAGE_SIZE)
    .offset((page - 1) * SUBMISSION_PAGE_SIZE);

  // Categories for the current page only — one extra query by page ids,
  // mirroring the apps-rows.ts pattern.
  const pageIds = rows.map((r) => r.id);
  const catRows =
    pageIds.length > 0
      ? await db
          .select({
            submissionId: appSubmissionsCategories.appsubmissionId,
            id: categories.id,
            nameEn: categories.nameEn,
            nameAr: categories.nameAr,
          })
          .from(appSubmissionsCategories)
          .innerJoin(categories, eq(categories.id, appSubmissionsCategories.categoryId))
          .where(inArray(appSubmissionsCategories.appsubmissionId, pageIds))
      : [];
  const catsBySubmission = new Map<number, AdminSubmissionRow["categories"]>();
  for (const c of catRows) {
    const list = catsBySubmission.get(c.submissionId) ?? [];
    list.push({ id: c.id, nameEn: c.nameEn, nameAr: c.nameAr });
    catsBySubmission.set(c.submissionId, list);
  }

  const results = rows.map((r) => ({
    id: r.id,
    trackingId: r.trackingId,
    status: r.status,
    appNameEn: r.appNameEn,
    appNameAr: r.appNameAr,
    submitterName: r.submitterName,
    submitterEmail: r.submitterEmail,
    appIconUrl: r.appIconUrl,
    hasStoreLink: Boolean(r.googlePlayLink || r.appStoreLink || r.appGalleryLink),
    createdAt: r.createdAt,
    categories: catsBySubmission.get(r.id) ?? [],
  }));

  return { count: total, page, results };
}

export type SubmissionDetail = {
  id: number;
  trackingId: string;
  status: string;
  submitter: { name: string; email: string; phone: string; organization: string; isDeveloper: boolean };
  app: {
    nameEn: string;
    nameAr: string;
    shortDescriptionEn: string;
    shortDescriptionAr: string;
    descriptionEn: string;
    descriptionAr: string;
  };
  links: { googlePlay: string; appStore: string; appGallery: string; website: string };
  developer: { nameEn: string; nameAr: string; website: string; email: string };
  media: { appIconUrl: string; mainImageEn: string; mainImageAr: string; screenshotsEn: string[]; screenshotsAr: string[] };
  additionalNotes: string;
  crawledContent: string | null;
  adminNotes: string;
  rejectionReason: string;
  infoRequestMessage: string;
  categories: { id: number; nameEn: string; nameAr: string }[];
  submittedAt: Date;
  updatedAt: Date;
  reviewedAt: Date | null;
  createdApp: { id: number; nameEn: string; slug: string } | null;
  logs: { id: number; fromStatus: string; toStatus: string; changedBy: string | null; notes: string; createdAt: Date }[];
};

/** Single submission for the review page; null when the id does not exist. */
export async function getSubmissionDetail(id: number): Promise<SubmissionDetail | null> {
  const rows = await db
    .select({
      ...getTableColumns(appSubmissions),
      linkedAppId: apps.id,
      linkedAppNameEn: apps.nameEn,
      linkedAppSlug: apps.slug,
    })
    .from(appSubmissions)
    .leftJoin(apps, eq(apps.id, appSubmissions.createdAppId))
    .where(eq(appSubmissions.id, id))
    .limit(1);
  if (rows.length === 0) return null;
  const s = rows[0];

  const catRows = await db
    .select({
      id: categories.id,
      nameEn: categories.nameEn,
      nameAr: categories.nameAr,
    })
    .from(appSubmissionsCategories)
    .innerJoin(categories, eq(categories.id, appSubmissionsCategories.categoryId))
    .where(eq(appSubmissionsCategories.appsubmissionId, id))
    .orderBy(asc(categories.sortOrder), asc(categories.id));

  const logs = await db
    .select({
      id: submissionStatusLogs.id,
      fromStatus: submissionStatusLogs.fromStatus,
      toStatus: submissionStatusLogs.toStatus,
      changedBy: users.name,
      notes: submissionStatusLogs.notes,
      createdAt: submissionStatusLogs.createdAt,
    })
    .from(submissionStatusLogs)
    .leftJoin(users, eq(users.id, submissionStatusLogs.changedById))
    .where(eq(submissionStatusLogs.submissionId, id))
    .orderBy(asc(submissionStatusLogs.createdAt), asc(submissionStatusLogs.id));

  return {
    id: s.id,
    trackingId: s.trackingId,
    status: s.status,
    submitter: {
      name: s.submitterName,
      email: s.submitterEmail,
      phone: s.submitterPhone,
      organization: s.submitterOrganization,
      isDeveloper: s.isDeveloper,
    },
    app: {
      nameEn: s.appNameEn,
      nameAr: s.appNameAr,
      shortDescriptionEn: s.shortDescriptionEn,
      shortDescriptionAr: s.shortDescriptionAr,
      descriptionEn: s.descriptionEn,
      descriptionAr: s.descriptionAr,
    },
    links: {
      googlePlay: s.googlePlayLink,
      appStore: s.appStoreLink,
      appGallery: s.appGalleryLink,
      website: s.websiteLink,
    },
    developer: {
      nameEn: s.developerNameEn,
      nameAr: s.developerNameAr,
      website: s.developerWebsite,
      email: s.developerEmail,
    },
    media: {
      appIconUrl: s.appIconUrl,
      mainImageEn: s.mainImageEn,
      mainImageAr: s.mainImageAr,
      screenshotsEn: s.screenshotsEn,
      screenshotsAr: s.screenshotsAr,
    },
    additionalNotes: s.additionalNotes,
    crawledContent: s.crawledContent,
    adminNotes: s.adminNotes,
    rejectionReason: s.rejectionReason,
    infoRequestMessage: s.infoRequestMessage,
    categories: catRows,
    submittedAt: s.createdAt,
    updatedAt: s.updatedAt,
    reviewedAt: s.reviewedAt,
    createdApp:
      s.linkedAppId != null
        ? { id: s.linkedAppId, nameEn: s.linkedAppNameEn ?? "", slug: s.linkedAppSlug ?? "" }
        : null,
    logs,
  };
}

export type DashboardCounts = {
  appsPublished: number;
  appsDraft: number;
  appsArchived: number;
  subsPending: number;
  subsUnderReview: number;
  subsInfoRequested: number;
  subsApproved: number;
  subsPublished: number;
  subsRejected: number;
  views30d: number;
};

type DashboardRow = {
  apps_published: number;
  apps_draft: number;
  apps_archived: number;
  subs_pending: number;
  subs_under_review: number;
  subs_info_requested: number;
  subs_approved: number;
  subs_published: number;
  subs_rejected: number;
  views_30d: number;
};

/** Dashboard tiles: one round trip — apps + submissions grouped by status plus the 30d views count. */
export async function getDashboardCounts(): Promise<DashboardCounts> {
  const [row] = await db.execute<DashboardRow>(sql`
    WITH
      a AS (SELECT status, count(*)::int AS n FROM apps GROUP BY status),
      s AS (SELECT status, count(*)::int AS n FROM app_submissions GROUP BY status)
    SELECT
      coalesce((SELECT n FROM a WHERE status = 'published'), 0)      AS apps_published,
      coalesce((SELECT n FROM a WHERE status = 'draft'), 0)          AS apps_draft,
      coalesce((SELECT n FROM a WHERE status = 'archived'), 0)       AS apps_archived,
      coalesce((SELECT n FROM s WHERE status = 'pending'), 0)        AS subs_pending,
      coalesce((SELECT n FROM s WHERE status = 'under_review'), 0)   AS subs_under_review,
      coalesce((SELECT n FROM s WHERE status = 'info_requested'), 0) AS subs_info_requested,
      coalesce((SELECT n FROM s WHERE status = 'approved'), 0)       AS subs_approved,
      coalesce((SELECT n FROM s WHERE status = 'published'), 0)      AS subs_published,
      coalesce((SELECT n FROM s WHERE status = 'rejected'), 0)       AS subs_rejected,
      (SELECT count(*)::int FROM app_view_events WHERE viewed_at > now() - interval '30 days') AS views_30d
  `);
  return {
    appsPublished: row.apps_published,
    appsDraft: row.apps_draft,
    appsArchived: row.apps_archived,
    subsPending: row.subs_pending,
    subsUnderReview: row.subs_under_review,
    subsInfoRequested: row.subs_info_requested,
    subsApproved: row.subs_approved,
    subsPublished: row.subs_published,
    subsRejected: row.subs_rejected,
    views30d: row.views_30d,
  };
}

export type LinkableAppOption = {
  id: number;
  nameEn: string;
  nameAr: string;
  iconUrl: string | null;
};

/**
 * Published apps for the submission "mark as published" picker — the admin
 * links a submission to an app that is ALREADY listed instead of approving
 * a duplicate. Drafts/archives are excluded: linking to them would leave
 * the submitter tracking a non-public listing.
 */
export async function listLinkableApps(): Promise<LinkableAppOption[]> {
  return db
    .select({
      id: apps.id,
      nameEn: apps.nameEn,
      nameAr: apps.nameAr,
      iconUrl: apps.applicationIcon,
    })
    .from(apps)
    .where(eq(apps.status, "published"))
    .orderBy(asc(apps.nameEn))
    .limit(500);
}

// ---------------------------------------------------------------------------
// Apps CRUD readers (Task 8) — all uncached, fed straight into server actions.
// ---------------------------------------------------------------------------

/** Full apps row, straight from the schema select (legacy columns included). */
export type AppRow = typeof appsTable.$inferSelect;

export type AppEditData = {
  app: AppRow;
  categoryIds: number[];
  /** One entry per metadata type the app has values for, already grouped by typeId. */
  metadataOptionIds: { typeId: number; optionIds: number[] }[];
  /** app_screenshots rows; order = (language, sortOrder). */
  screenshots: { language: string; image: string; sortOrder: number }[];
};

export type { AppListItem } from "./apps-rows";

/** Everything the edit form island needs: row + category ids + metadata option ids + screenshot rows. */
export async function getAppForEdit(id: number): Promise<AppEditData | null> {
  const [app] = await db.select().from(apps).where(eq(apps.id, id)).limit(1);
  if (!app) return null;

  const [categoryIds, shots, metaRows] = await Promise.all([
    db
      .select({ categoryId: appsCategories.categoryId })
      .from(appsCategories)
      .where(eq(appsCategories.appId, id)),
    db
      .select({
        language: appScreenshots.language,
        image: appScreenshots.image,
        sortOrder: appScreenshots.sortOrder,
      })
      .from(appScreenshots)
      .where(eq(appScreenshots.appId, id))
      .orderBy(asc(appScreenshots.language), asc(appScreenshots.sortOrder), asc(appScreenshots.id)),
    db
      .select({
        metadataTypeId: metadataOptions.metadataTypeId,
        optionId: appMetadataValues.metadataOptionId,
      })
      .from(appMetadataValues)
      .innerJoin(metadataOptions, eq(metadataOptions.id, appMetadataValues.metadataOptionId))
      .where(eq(appMetadataValues.appId, id)),
  ]);

  const byType = new Map<number, number[]>();
  for (const m of metaRows) {
    const list = byType.get(m.metadataTypeId) ?? [];
    list.push(m.optionId);
    byType.set(m.metadataTypeId, list);
  }

  return {
    app,
    categoryIds: categoryIds.map((c) => c.categoryId),
    metadataOptionIds: [...byType.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([typeId, optionIds]) => ({ typeId, optionIds: [...new Set(optionIds)] })),
    screenshots: shots,
  };
}

export type AdminDeveloperOption = {
  id: number;
  nameEn: string;
  nameAr: string;
  website: string | null;
  isVerified: boolean;
};

export type DeveloperFilters = { search?: string; verified?: boolean };

/**
 * Developer rows for the app form / taxonomy table. Optional filters:
 * `search` matches nameEn/nameAr/website/email (empty/whitespace = no filter);
 * `verified` applies only when defined. Ordering: nameEn asc.
 */
export async function getAllDevelopers(f?: DeveloperFilters): Promise<AdminDeveloperOption[]> {
  const conds: SQL[] = [];
  const search = f?.search?.trim();
  if (search) {
    const raw = `%${escapeLike(search)}%`;
    conds.push(
      or(
        sql`${developers.nameEn} ILIKE ${raw} ESCAPE '\\'`,
        sql`${developers.nameAr} ILIKE ${raw} ESCAPE '\\'`,
        sql`${developers.website} ILIKE ${raw} ESCAPE '\\'`,
        sql`${developers.email} ILIKE ${raw} ESCAPE '\\'`
      )!
    );
  }
  if (f?.verified !== undefined) conds.push(eq(developers.isVerified, f.verified));
  const where = conds.length > 0 ? and(...conds) : undefined;

  return db
    .select({
      id: developers.id,
      nameEn: developers.nameEn,
      nameAr: developers.nameAr,
      website: developers.website,
      isVerified: developers.isVerified,
    })
    .from(developers)
    .where(where)
    .orderBy(asc(developers.nameEn));
}

export type CategoryEditRow = typeof categories.$inferSelect;

/** Full category row for the `[id]` edit page prefill; null when the id does not exist. */
export async function getCategoryForEdit(id: number): Promise<CategoryEditRow | null> {
  const [row] = await db.select().from(categories).where(eq(categories.id, id)).limit(1);
  return row ?? null;
}

export type DeveloperEditRow = typeof developers.$inferSelect;

/** Full developer row for the `[id]` edit page prefill; null when the id does not exist. */
export async function getDeveloperForEdit(id: number): Promise<DeveloperEditRow | null> {
  const [row] = await db.select().from(developers).where(eq(developers.id, id)).limit(1);
  return row ?? null;
}

export type AdminCategoryOption = {
  id: number;
  nameEn: string;
  nameAr: string;
  slug: string;
  sortOrder: number;
  isActive: boolean;
};

export type CategoryFilters = { search?: string; active?: boolean };

/**
 * Category rows for the app form / taxonomy table. Optional filters:
 * `search` matches nameEn/nameAr/slug (empty/whitespace = no filter);
 * `active` applies only when defined. Ordering: sortOrder, nameEn asc.
 */
export async function getAllCategories(f?: CategoryFilters): Promise<AdminCategoryOption[]> {
  const conds: SQL[] = [];
  const search = f?.search?.trim();
  if (search) {
    const raw = `%${escapeLike(search)}%`;
    conds.push(
      or(
        sql`${categories.nameEn} ILIKE ${raw} ESCAPE '\\'`,
        sql`${categories.nameAr} ILIKE ${raw} ESCAPE '\\'`,
        sql`${categories.slug} ILIKE ${raw} ESCAPE '\\'`
      )!
    );
  }
  if (f?.active !== undefined) conds.push(eq(categories.isActive, f.active));
  const where = conds.length > 0 ? and(...conds) : undefined;

  return db
    .select({
      id: categories.id,
      nameEn: categories.nameEn,
      nameAr: categories.nameAr,
      slug: categories.slug,
      sortOrder: categories.sortOrder,
      isActive: categories.isActive,
    })
    .from(categories)
    .where(where)
    .orderBy(asc(categories.sortOrder), asc(categories.nameEn));
}

export type AdminMetadataTypeWithOptions = {
  id: number;
  name: string;
  labelEn: string;
  labelAr: string;
  isMultiSelect: boolean;
  sortOrder: number;
  options: { id: number; value: string; labelEn: string; labelAr: string }[];
};

/** Active metadata types (ordered) each with its active options (ordered). */
export async function getAllMetadataTypesWithActiveOptions(): Promise<AdminMetadataTypeWithOptions[]> {
  const types = await db
    .select({
      id: metadataTypes.id,
      name: metadataTypes.name,
      labelEn: metadataTypes.labelEn,
      labelAr: metadataTypes.labelAr,
      isMultiSelect: metadataTypes.isMultiSelect,
      sortOrder: metadataTypes.sortOrder,
    })
    .from(metadataTypes)
    .where(eq(metadataTypes.isActive, true))
    .orderBy(asc(metadataTypes.sortOrder), asc(metadataTypes.id));
  if (types.length === 0) return [];

  const optionRows = await db
    .select({
      id: metadataOptions.id,
      value: metadataOptions.value,
      labelEn: metadataOptions.labelEn,
      labelAr: metadataOptions.labelAr,
      metadataTypeId: metadataOptions.metadataTypeId,
    })
    .from(metadataOptions)
    .where(
      and(
        eq(metadataOptions.isActive, true),
        inArray(
          metadataOptions.metadataTypeId,
          types.map((t) => t.id)
        )
      )
    )
    .orderBy(asc(metadataOptions.sortOrder), asc(metadataOptions.id));

  const optionsByType = new Map<number, AdminMetadataTypeWithOptions["options"]>();
  for (const o of optionRows) {
    const list = optionsByType.get(o.metadataTypeId) ?? [];
    list.push({ id: o.id, value: o.value, labelEn: o.labelEn, labelAr: o.labelAr });
    optionsByType.set(o.metadataTypeId, list);
  }

  return types.map((t) => ({
    id: t.id,
    name: t.name,
    labelEn: t.labelEn,
    labelAr: t.labelAr,
    isMultiSelect: t.isMultiSelect,
    sortOrder: t.sortOrder,
    options: optionsByType.get(t.id) ?? [],
  }));
}

export type AdminMetadataOptionRow = {
  id: number;
  value: string;
  labelEn: string;
  labelAr: string;
  descriptionEn: string;
  descriptionAr: string;
  sortOrder: number;
  isActive: boolean;
  icon: string | null;
  color: string | null;
  /** Apps using this option (app_metadata_values rows). */
  appCount: number;
};

export type AdminMetadataTypeWithAllOptions = {
  id: number;
  name: string;
  labelEn: string;
  labelAr: string;
  descriptionEn: string;
  descriptionAr: string;
  isMultiSelect: boolean;
  sortOrder: number;
  isActive: boolean;
  icon: string | null;
  options: AdminMetadataOptionRow[];
};

/**
 * Every metadata type (active or not — the admin edits them all) ordered by
 * sortOrder, each with ALL of its options (incl. inactive) nested ordered by
 * sortOrder. Each option carries its app usage count (app_metadata_values join).
 */
export async function getAllMetadataTypesWithAllOptions(): Promise<AdminMetadataTypeWithAllOptions[]> {
  const types = await db
    .select({
      id: metadataTypes.id,
      name: metadataTypes.name,
      labelEn: metadataTypes.labelEn,
      labelAr: metadataTypes.labelAr,
      descriptionEn: metadataTypes.descriptionEn,
      descriptionAr: metadataTypes.descriptionAr,
      isMultiSelect: metadataTypes.isMultiSelect,
      sortOrder: metadataTypes.sortOrder,
      isActive: metadataTypes.isActive,
      icon: metadataTypes.icon,
    })
    .from(metadataTypes)
    .orderBy(asc(metadataTypes.sortOrder), asc(metadataTypes.id));
  if (types.length === 0) return [];

  const optionRows = await db
    .select({
      id: metadataOptions.id,
      metadataTypeId: metadataOptions.metadataTypeId,
      value: metadataOptions.value,
      labelEn: metadataOptions.labelEn,
      labelAr: metadataOptions.labelAr,
      descriptionEn: metadataOptions.descriptionEn,
      descriptionAr: metadataOptions.descriptionAr,
      sortOrder: metadataOptions.sortOrder,
      isActive: metadataOptions.isActive,
      icon: metadataOptions.icon,
      color: metadataOptions.color,
      appCount: sql<number>`count(${appMetadataValues.id})::int`,
    })
    .from(metadataOptions)
    .leftJoin(appMetadataValues, eq(appMetadataValues.metadataOptionId, metadataOptions.id))
    .where(inArray(metadataOptions.metadataTypeId, types.map((t) => t.id)))
    .groupBy(metadataOptions.id)
    .orderBy(asc(metadataOptions.sortOrder), asc(metadataOptions.id));

  const optionsByType = new Map<number, AdminMetadataOptionRow[]>();
  for (const o of optionRows) {
    const list = optionsByType.get(o.metadataTypeId) ?? [];
    list.push({
      id: o.id,
      value: o.value,
      labelEn: o.labelEn,
      labelAr: o.labelAr,
      descriptionEn: o.descriptionEn,
      descriptionAr: o.descriptionAr,
      sortOrder: o.sortOrder,
      isActive: o.isActive,
      icon: o.icon,
      color: o.color,
      appCount: Number(o.appCount),
    });
    optionsByType.set(o.metadataTypeId, list);
  }

  return types.map((t) => ({ ...t, options: optionsByType.get(t.id) ?? [] }));
}

/** Light rows for the admin sidebar submenu: every type ordered, no options. */
export type MetadataNavRow = {
  id: number;
  name: string;
  labelEn: string;
  labelAr: string;
  isActive: boolean;
};

export async function getMetadataTypesNav(): Promise<MetadataNavRow[]> {
  return db
    .select({
      id: metadataTypes.id,
      name: metadataTypes.name,
      labelEn: metadataTypes.labelEn,
      labelAr: metadataTypes.labelAr,
      isActive: metadataTypes.isActive,
    })
    .from(metadataTypes)
    .orderBy(asc(metadataTypes.sortOrder), asc(metadataTypes.id));
}

export type MetadataTypeSummary = {
  id: number;
  name: string;
  labelEn: string;
  labelAr: string;
  descriptionEn: string;
  descriptionAr: string;
  isMultiSelect: boolean;
  sortOrder: number;
  isActive: boolean;
  icon: string | null;
  /** Options on this type. */
  optionsCount: number;
  /** app_metadata_values rows reached through this type's options. */
  appsTotal: number;
};

/**
 * Every metadata type (active or not) with option + app-usage counts — the
 * list page query. No option rows are loaded, so Riwayah-style types with
 * many options stay cheap.
 */
export async function getMetadataTypesSummary(): Promise<MetadataTypeSummary[]> {
  const rows = await db
    .select({
      id: metadataTypes.id,
      name: metadataTypes.name,
      labelEn: metadataTypes.labelEn,
      labelAr: metadataTypes.labelAr,
      descriptionEn: metadataTypes.descriptionEn,
      descriptionAr: metadataTypes.descriptionAr,
      isMultiSelect: metadataTypes.isMultiSelect,
      sortOrder: metadataTypes.sortOrder,
      isActive: metadataTypes.isActive,
      icon: metadataTypes.icon,
      optionsCount: sql<number>`count(distinct ${metadataOptions.id})::int`,
      appsTotal: sql<number>`count(${appMetadataValues.id})::int`,
    })
    .from(metadataTypes)
    .leftJoin(metadataOptions, eq(metadataOptions.metadataTypeId, metadataTypes.id))
    .leftJoin(appMetadataValues, eq(appMetadataValues.metadataOptionId, metadataOptions.id))
    .groupBy(metadataTypes.id)
    .orderBy(asc(metadataTypes.sortOrder), asc(metadataTypes.id));

  return rows.map((r) => ({
    ...r,
    optionsCount: Number(r.optionsCount),
    appsTotal: Number(r.appsTotal),
  }));
}

/** One metadata type with ALL of its options + per-option app counts; null when missing. */
export async function getMetadataTypeWithOptions(
  id: number
): Promise<AdminMetadataTypeWithAllOptions | null> {
  const [t] = await db
    .select({
      id: metadataTypes.id,
      name: metadataTypes.name,
      labelEn: metadataTypes.labelEn,
      labelAr: metadataTypes.labelAr,
      descriptionEn: metadataTypes.descriptionEn,
      descriptionAr: metadataTypes.descriptionAr,
      isMultiSelect: metadataTypes.isMultiSelect,
      sortOrder: metadataTypes.sortOrder,
      isActive: metadataTypes.isActive,
      icon: metadataTypes.icon,
    })
    .from(metadataTypes)
    .where(eq(metadataTypes.id, id))
    .limit(1);
  if (!t) return null;

  const optionRows = await db
    .select({
      id: metadataOptions.id,
      value: metadataOptions.value,
      labelEn: metadataOptions.labelEn,
      labelAr: metadataOptions.labelAr,
      descriptionEn: metadataOptions.descriptionEn,
      descriptionAr: metadataOptions.descriptionAr,
      sortOrder: metadataOptions.sortOrder,
      isActive: metadataOptions.isActive,
      icon: metadataOptions.icon,
      color: metadataOptions.color,
      appCount: sql<number>`count(${appMetadataValues.id})::int`,
    })
    .from(metadataOptions)
    .leftJoin(appMetadataValues, eq(appMetadataValues.metadataOptionId, metadataOptions.id))
    .where(eq(metadataOptions.metadataTypeId, id))
    .groupBy(metadataOptions.id)
    .orderBy(asc(metadataOptions.sortOrder), asc(metadataOptions.id));

  return {
    ...t,
    options: optionRows.map((o) => ({ ...o, appCount: Number(o.appCount) })),
  };
}

export type MetadataOptionEditRow = typeof metadataOptions.$inferSelect;

/** Full option row for the `[id]/options/[optionId]` edit page; null when missing. */
export async function getMetadataOptionForEdit(id: number): Promise<MetadataOptionEditRow | null> {
  const [row] = await db.select().from(metadataOptions).where(eq(metadataOptions.id, id)).limit(1);
  return row ?? null;
}

/** All apps (any status) referencing the developer — delete-protection signal. */
export async function getDeveloperAppCount(developerId: number): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(apps)
    .where(eq(apps.developerId, developerId));
  return row.n;
}
