<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Releases

Releases are GitHub releases + git tags on `main`. Tag names have **no `v` prefix** (`1.0.0`, `1.0.1`) and match `package.json` `version` exactly.

### Steps

1. **Finish and verify the work first.** Commit everything relevant; the tree should be clean apart from the release commit itself. Run `npm run build` (and `npm test` if behavior changed) before releasing.
2. **Bump the version** (semver from the latest tag: `git tag --sort=-creatordate | head -1`):
   ```bash
   npm version <major>.<minor>.<patch> --no-git-tag-version
   ```
   Commit it as `chore(release): vX.Y.Z`.
3. **Push `main`, then tag and publish:**
   ```bash
   git push origin main
   git tag X.Y.Z && git push origin X.Y.Z
   gh release create X.Y.Z --title "vX.Y.Z" --notes "..."
   ```
4. **Release notes** must include **all changes since the previous tag**. Generate the list with `git log --format="%ad %s" --date=short <prev-tag>..HEAD`, group into Features / Fixes / Chores, and end with the compare link:
   `**Full Changelog**: https://github.com/Itqan-community/quran-apps-directory/compare/<prev>...<new>`
5. **Confirm with the user before creating/pushing the release** unless they already said "release it".

### Post-release

- Production deploy is a manual step on the VPS (see `docs/deploy-docker.md`):
  `docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build`.
  The live site keeps running the old build until this happens — say so in the summary.
- `NEXT_PUBLIC_*` env vars (e.g. `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_GA_ID`) are **build args** — they must be present in `.env.prod` at `--build` time, a restart is not enough. `.env.prod` is git-ignored; changes there never travel with the repo.
- Verify the live site after deploy (health endpoint, then the changed behavior).

### Guidelines

- Never include secrets/DSN values in release notes or committed files (`.env.local`/`.env.prod` are git-ignored for this reason).
- Do not release from a dirty tree or from commits that failed CI; `main` is protected with a required status check (`check / check`).
- The old Angular repo (`quran-apps-directory` on disk elsewhere) is dead — never release from or fix it.
- `AGENTS.md` is partly machine-managed: the `nextjs-agent-*` blocks are rewritten by `next dev`/`next build`. Keep hand-written sections (like this one) outside those markers and commit the file whenever the managed blocks change.
