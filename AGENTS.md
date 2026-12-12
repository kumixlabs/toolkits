# AGENTS.md

## Quick Rules

- **Always use `bun`, never `npm`/`yarn`.** Bun version is pinned by `packageManager` in `package.json`; CI (`oven-sh/setup-bun@v2`) reads it — never set `bun-version` in workflows.
- Engines: `node >= 24`, `bun >= 1.4.0`.
- Workspaces: `packages/**`, `apps/**` (defined in `package.json`).
- Internal deps use workspace protocol: `"@kumix/other": "workspace:*"`.
- `bun install` runs `prepare` → installs Husky hooks (v9, `.husky/_/`, gitignored).
- `typescript` is a root-only devDependency; packages don't declare it and use the root `tsc`. TS 7 (native) is safe here: only `tsc` runs; Biome/Vitest/Bun never touch the compiler API. Drop to 6.x only if adding tools that need it (typescript-eslint type-aware, ts-patch, ts-morph, TypeDoc, `next build` type-check).

## Workspace Layout

- `packages/*` — libs: `@kumix/utils` (utility functions, client + server exports), `@kumix/email` (SaaS email templates/sending; Resend/Nodemailer via dynamic imports), `@kumix/storage` (S3-compatible & Cloudinary abstraction), `@kumix/mcp` (private MCP server documenting the other packages). `@kumix/mcp` is `private: true` — nothing publishes until you remove that flag.
- No lib depends on another lib; if one is added, turbo `^build` handles ordering.
- `@kumix/mcp` is in changeset `ignore` (`.changeset/config.json`) — excluded from versioning even if made public.
- `scripts/publish.sh` only scans `packages/**` for `package.json`, skips `"private": true`, and is **idempotent** — skips exact versions already on the registry (`npm view pkg@version`); tags are created only after every publish succeeded.

## Commands

```bash
bun install                 # also installs husky hooks
bun run build               # turbo build (dependsOn: ^build; tsdown per package, mcp uses tsc)
bun run types:check         # turbo types:check (dependsOn: ^build)
bun run lint                # biome check (root-level, NOT turbo)
bun run lint:fix            # biome check --write --unsafe
bun run format              # biome format --write
bun run format:check        # biome format (check only)
bun run dev                 # turbo dev (persistent)
bun run test                # turbo test (dependsOn: build; vitest run per package)
bun run test:watch          # turbo test:watch (persistent)
bun run test:coverage       # turbo test:coverage (vitest run --coverage)
bun run clean               # turbo clean
bun run clean:all           # turbo clean:all && bun -e fs.rmSync(.turbo, bun.lock, .husky/_, node_modules)
bunx changeset              # create a changeset
bun run version             # changeset version && bun update
bun run release             # bash scripts/publish.sh (packages/** only, not apps/)
```

Filter to a single workspace:

```bash
bun run build --filter=@kumix/email
bun run types:check --filter=@kumix/storage
bun run test --filter=@kumix/utils
bun add <pkg> --filter=@kumix/email
```

## Package Build & Test Quirks

- `utils`, `email`, `storage`: ESM-only (`type: module`), built with `tsdown` — do not reintroduce `tsup`. Each `tsconfig.json` covers `src` + `test` (used by `types:check`, so tests are type-checked); tsdown only bundles the entries listed in `tsdown.config.ts`.
- Peer dependencies (`react`, `@aws-sdk/*`, `cloudinary`, …) are optional and dynamic-imported inside the packages. Keep them unbundled via `deps.neverBundle` in each `tsdown.config.ts`.
- Multi-runtime (Node, Bun, Deno, Cloudflare Workers/Edge): no top-level `node:*` imports in shared code — dynamically import or gate behind runtime checks. Crypto helpers use `globalThis.crypto.getRandomValues`, not `node:crypto`.
- `@kumix/mcp` runs `node dist/index.js --test` for tests, so its `test` needs `dist/` — turbo's `test` task depends on `build` for this reason.
- Vitest (utils, email, storage): coverage thresholds enforced: **lines 90%, branches 85%** — dropping below fails `test:coverage`. Paths excluded in a package's vitest config (e.g. browser DOM functions in `utils`) are skipped for coverage.

## Pipeline (turbo.json)

- `build`, `types:check` depend on `^build`; `test`, `test:coverage`, `start` depend on `^build` **and** own `build` (`@kumix/mcp` runs against `dist/`).
- `dev`, `start`, `test:watch` are persistent (long-running, not cached).
- `clean`/`clean:all` not cached.
- `build`/`test`/`test:coverage` inputs include `.env*` — env file changes bust the cache.
- `test`/`test:coverage` pass through `NODE_ENV` and `CI`.
- `lint`/`format`/`lint:fix` run Biome directly at root, NOT via turbo.

## Pre-commit Hooks (Husky v9)

- `pre-commit` → `bunx lint-staged`:
  - `*.{js,jsx,ts,tsx,cjs,mjs,cts,mts}` → `biome check --write --no-errors-on-unmatched`
  - `*.{md,yml,yaml,json,jsonc,html}` → `biome format --write --no-errors-on-unmatched` (only json/jsonc are formatted; others no-op)
- `commit-msg` → `commitlint --edit`.

## Commit Convention

Commitlint enforces types: `feat`, `feature`, `fix`, `perf`, `refactor`, `revert`, `docs`, `build`, `test`, `ci`, `style`, `chore` (`.commitlintrc.cjs`). Format: `type(scope?): message`.

## Changesets

- Repo: `kumixlabs/toolkits`.
- `commit: false` — changeset PRs are auto-committed by CI, not locally.
- `access: public`, `baseBranch: main`, `bumpVersionsWithWorkspaceProtocolOnly: true`.
- `ignore: ["@kumix/mcp"]`, `updateInternalDependencies: "patch"`.

## CI

- Shared checks live in `.github/actions/checks` (composite action): Bun from `packageManager` → `bun install --frozen-lockfile` → build → lint → types:check → test.
- **Lint** (`.github/workflows/lint.yml`): PRs + pushes to `main` → shared checks.
- **Release** (`.github/workflows/release.yml`): push to `main` touching `.changeset/**` or `packages/**` → shared checks → `changesets/action@v2` (version PR or publish; later steps auto-skip if checks fail). Requires `@changesets/cli@3`: the action passes `CHANGESETS_OUTPUT` (ndjson path) to the publish script, and `changeset git-tag` (last step of `scripts/publish.sh`) writes one `git-tag` event per newly created tag. The action uses those events to push tags and create GitHub Releases via the GitHub API (defaults `push-git-tags`/`create-github-releases`, `push-with-git-cli: false`) and configures the git user itself. `fetch-depth: 0` on checkout is required so `git-tag` sees existing tags and skips them — otherwise it re-emits every package and `createRef` fails. Token via `github-token` input using `GH_PAT || GITHUB_TOKEN`; `NPM_TOKEN` for npm.

## Other

- Biome extends `@kumix/biome-config/base` (`biome.jsonc`).
- `CLAUDE.md` points here as the single source of truth — keep both in sync.
- CodeRabbit auto-reviews PRs to `main`, `canary`, `fix/*`, `chore/*`, `feat/*` (`.coderabbit.yaml`).
- Dependabot: weekly npm (root only — single `bun.lock` covers all workspaces) and github-actions updates; commit prefixes `build(deps)`, `build(deps-dev)`, `ci(deps)`.
