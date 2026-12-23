# WYK Maths Team

Production mathematics practice and assessment platform for a secondary-school olympiad team: **https://moj.wyk.edu.hk**.

The application is a native JavaScript multi-page site backed by Vercel Serverless Functions and MongoDB Atlas. It includes a problem bank, numeric/script judging, AI-assisted grading, timed contests, head-to-head matches, a gamified study map, course readers, and an administrative console.

## Repository layout

```text
*.html                 Public pages and grouped routes
api/                   Vercel serverless endpoints (one module per action group)
lib/                   Shared server code: auth, Mongo pool, judging, AI/model helpers
assets/js/core/        Client foundation: transport, auth, catalog cache, preferences
assets/js/pages/       Per-page scripts
assets/css/            Hand-authored CSS and theme tokens
tools/                 Local server, asset versioning, bundling, audits
tests/                 Node test suite (node:test)
scripts/               Maintenance/import/check utilities
private/               Local-only source material and operator files (gitignored)
data/                  Local-only extracted content and assets (gitignored)
vercel.json            Production routing and cache headers
```

Student data, real problem-bank exports, secrets, and large media are **not** committed.

## Local development

Requirements: Node.js 24, npm, and access to the required services (normally MongoDB Atlas).

```bash
npm install
# create .env.local with the required variables; never commit it
npm run serve                 # node tools/serve.mjs, default http://127.0.0.1:3000
node tools/serve.mjs 3100     # or choose a port
```

`tools/serve.mjs` reproduces the production shape locally:

- Serves static files and maps `/api/<name>` to `api/<name>.js`.
- Generates clean-URL page rewrites from `vercel.json`; no hand-maintained route list.
- Rewrites external HTML `src`/`href` URLs to `/__cdn/x?u=…`, downloads them once, and caches them under `.dev-cache/cdn` (safe to delete). External CSS `url()`/`@import` references are cached too.
- Serves HTML with `no-store`, so page changes appear on refresh.
- By default reloads each API **entry module** per request. Shared ESM dependencies under `lib/` stay cached: restart the server (or use a fresh port) after editing `lib/`.
- `--no-reload` or `SERVE_NO_RELOAD=1` caches API modules like production; `DEV_VERBOSE=1` logs endpoint timings.

## Environment configuration

Start from the fully commented [.env.example](.env.example): every variable is documented there with its purpose and where to obtain it.

```bash
cp .env.example .env.local
# fill in real values in .env.local; it is gitignored
npm run serve
```

`tools/serve.mjs` loads `.env.local` first, then `.env` without overriding values already present in the process environment. The minimum useful local setup is:

| Variable | Purpose | Where to get it |
|---|---|---|
| `MONGODB_URI` | MongoDB connection string | MongoDB Atlas → Database → Connect → Drivers (database user + cluster host) |
| `MONGODB_DB` | Database name (production: `wyk_math`) | Atlas database name |
| `JWT_SECRET` | Signs login/session JWTs | Generate with `openssl rand -hex 32` |
| `ALLOWED_DOMAIN` | Restricts school-email login domain | School Microsoft tenant/domain, e.g. `cloud.wyk.edu.hk` |

Feature-specific variables can stay blank until that feature is used: DeepSeek/Qwen/Anthropic keys for AI grading, Cloudinary for uploads, GitHub tokens for static-asset publishing, Microsoft OAuth for SSO, Vercel token for deployment automation, and optional pool-tuning variables. Never commit `.env`, `.env.local`, or real secret values. On Vercel, add the same names under **Project Settings → Environment Variables** for Production/Preview/Development.

All server endpoints must share the single pooled `MongoClient` from `lib/mongo.js`; do not instantiate another client per request.

## Exposing localhost publicly (tunnel / “port forwarding without router access”)

For temporary public previews, keep `node tools/serve.mjs` running on `http://127.0.0.1:3000` and open an outbound tunnel. No router port-forwarding or public IP is required.

### Option A — Cloudflare Tunnel (free quick tunnel)

```bash
# install cloudflared: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
cloudflared tunnel --url http://127.0.0.1:3000
```

Cloudflare prints a public `https://<random>.trycloudflare.com` URL. For a stable hostname with a domain on Cloudflare:

```bash
cloudflared tunnel login
cloudflared tunnel create moj-dev
# ~/.cloudflared/config.yml:
# tunnel: <tunnel-id>
# credentials-file: /path/to/<tunnel-id>.json
# ingress:
#   - hostname: dev.example.com
#     service: http://127.0.0.1:3000
#   - service: http_status:404
cloudflared tunnel route dns moj-dev dev.example.com
cloudflared tunnel run moj-dev
```

### Option B — ngrok

```bash
# install from https://ngrok.com/download and authenticate once: ngrok config add-authtoken <token>
ngrok http 3000
```

### Option C — reverse SSH via a VPS you control

On the VPS, expose the reverse port with nginx/Caddy (TLS); from the local machine:

```bash
ssh -N -R 8080:127.0.0.1:3000 user@your-vps.example.com
```

Tunnel notes: update `WEBAUTHN_ORIGIN`, `WEBAUTHN_RP_ID`, Microsoft redirect URI, and `ALLOWED_DOMAIN` to match the public HTTPS URL when testing those flows. A local tunnel can reach your configured database and real accounts—use a test database when possible, stop the tunnel with `Ctrl+C` when finished, and never paste secrets into a tunneled page.

## Judging and grading

- **Numeric judge:** accepts a finite number within `1e-6` of the stored answer.
- **Custom logic:** optional author JavaScript runs in a QuickJS WebAssembly sandbox (16 MB memory, 1.5 s limit); score 100 = Accepted.
- **AI steps/image grading:** `/api/steps-grade` and `/api/image-grade` grade working and photos through the configured model chain; a score of 100 records acceptance.
- Problems without numeric `ans` or custom `logic` need AI-graded modes or a proper judge implementation.

## Knowledge classification and consensus

The skill graph and `problem_vectors` are maintained by a resumable, accuracy-first DeepSeek Flash pipeline:

```bash
# 1) Discover missing atomic knowledge points from a stratified problem sample
node tools/consensus-classify.mjs --phase=discover --regex=^MC --sample=300 --per=20

# 2) Run several independent seeded Flash roles per problem against the final taxonomy
node tools/consensus-classify.mjs --phase=classify --regex=^MC --per=30
node tools/consensus-classify.mjs --phase=classify --per=30   # continue with all remaining problems

# 3) Aggregate majority votes into consensus vectors and update MongoDB
node tools/apply-consensus-vectors.mjs          # report + data/skills-v2/consensus-vectors.json
node tools/apply-consensus-vectors.mjs --apply  # backup then upsert problem_vectors
```

- Only `DEEPSEEK_API_KEY` is required; all passes use `deepseek-flash`. No other model provider is called.
- Roles use different seeds/focus (theorem audit, solver, taxonomy editor, foundations, verifier) to provide independent votes on the same model.
- Raw per-role JSONL checkpoints under `data/skills-v2/raw/` make every run resumable; successful problem/model pairs are skipped.
- A skill enters consensus when supported by at least 60% of valid roles (minimum 2), with depth from confidence-weighted majority and up to 8 skills.
- Taxonomy enrichment and backups live in `data/skills-v2/`; `tools/apply-taxonomy-v2.mjs` updates the English skill metadata and additions.
- My Skills (`/skills`) uses English names/descriptions first and includes search across all knowledge points.

## Assets and cache busting

Vercel caches `/assets/**` as immutable. Every script/style reference therefore carries a content hash:

```html
<script src="/assets/js/problems-list.js?v=25217204"></script>
```

After editing JS/CSS/HTML:

```bash
node tools/version-assets.mjs        # rewrite hashes in HTML
node tools/version-assets.mjs --check
node tools/build-bundle.mjs --check  # shared scripts/bundle consistency
node tools/build-bundle.mjs          # only when a bundled shared script changed
```

Shared bundle lists live in `tools/build-bundle.mjs` and `assets/js/bundle-loader.js`; keep them in sync. Per-page scripts under `assets/js/pages/` and the problems stylesheet are loaded directly and only need version stamping.

## Tests and checks

```bash
npm test                 # node --test tests/*.test.mjs
npm run check:syntax     # JS/JSON syntax
npm run check:versions   # asset fingerprints
npm run test:db          # Mongo pool/concurrency test against local server
npm run test:guards
```

## Deploy on Vercel

### Option A — Git integration (recommended)

1. Push this repository to GitHub (`wyk-maths-team/source-code`, branch `main`).
2. In Vercel Dashboard choose **Add New → Project → Import Git Repository**.
3. Framework preset: **Other**. No client build is required (static pages + `api/*.js` functions are deployed as authored); Node.js version from `package.json` is 24.x. Install command `npm install`; leave Build Command empty unless you want `npm run check:syntax`.
4. Add environment variables from `.env.example` under **Project Settings → Environment Variables** (Production, and Preview if needed). At minimum set `MONGODB_URI`, `MONGODB_DB`, `JWT_SECRET`, `ALLOWED_DOMAIN`.
5. Deploy. Every subsequent push to `main` triggers a production deployment.
6. Add the custom domain `moj.wyk.edu.hk` under **Domains** and configure DNS as Vercel instructs. Update `WEBAUTHN_ORIGIN=https://moj.wyk.edu.hk`, `WEBAUTHN_RP_ID=moj.wyk.edu.hk`, OAuth redirect URLs, then redeploy.

### Option B — Vercel CLI

```bash
npm install -g vercel
vercel login
vercel link                 # link this directory to the Vercel project
# add secrets/variables for required environments, e.g.
printf '%s' "$MONGODB_URI" | vercel env add MONGODB_URI production
printf '%s' "$MONGODB_DB"  | vercel env add MONGODB_DB production
printf '%s' "$JWT_SECRET"  | vercel env add JWT_SECRET production
vercel --prod               # deploy production
```

Use the Dashboard for bulk editing or repeat `vercel env add NAME preview` / `development` as needed. Environment-variable changes require a redeploy to take effect. Test with `vercel dev` or `vercel env pull .env.local` (keep pulled files local).

### Deployment notes

- Large statement/figure assets are served from `wyk-math-team/static` through jsDelivr (`cdn.jsdelivr.net/gh/wyk-math-team/static@main/...`), not from this repository.
- Bump/refresh `metadata.problemsVersion` after problem-bank writes so serverless catalog caches invalidate.
- When changing database-backed content, validate IDs, answers, difficulty fields and image URLs before writing production.
- Production uses real student accounts and records: protect `.env.local`, Vercel tokens, and production database credentials.
