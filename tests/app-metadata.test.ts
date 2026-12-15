import { describe, it, expect, vi } from "vitest";

const APP = {
  id: 1,
  slug: "1-wahy_1",
  nameEn: "Wahy",
  nameAr: "وَحي",
  shortDescriptionEn: "A Quran companion",
  shortDescriptionAr: "رفيقك في رحلة القرآن",
  mainImageEn: "https://cdn.example/main_en.webp",
  mainImageAr: "https://cdn.example/main_ar.webp",
};

process.env.DATABASE_URL ??= "postgres://postgres:postgres@localhost:5433/qad_test";

vi.mock("@/app/[lang]/(site)/app/[id]/app-detail", () => ({ default: () => null }));

vi.mock("@/lib/cache/apps", () => ({
  getAppCached: async () => APP,
  getAppsCached: async () => [],
}));

import { generateMetadata } from "@/app/[lang]/(site)/app/[id]/page";

describe("app detail metadata", () => {
  it("points share images at the generated per-app card", async () => {
    const meta = await generateMetadata({
      params: Promise.resolve({ lang: "ar", id: "1-wahy_1" }),
    });
    expect(meta.openGraph?.images).toEqual([{ url: "/ar/app/1-wahy_1/opengraph-image" }]);
    expect(meta.twitter?.images).toEqual(["/ar/app/1-wahy_1/opengraph-image"]);
  });
});
