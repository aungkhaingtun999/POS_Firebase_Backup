# Cloudflare Pages deployment (Firebase remains the backend)

This repository can serve its Vite/React frontend from Cloudflare Pages. Firebase
continues to provide Authentication, Firestore, Storage, and callable Functions
that the browser SDK already uses. This change does not migrate or modify Firebase
data, security rules, authentication providers, or the Firebase project.

## Cloudflare Pages settings

Connect the GitHub repository `aungkhaingtun999/POS_Firebase_Backup` to Cloudflare
Pages and use these build settings:

| Setting | Value |
| --- | --- |
| Production branch | `deploy/cloudflare-pages-integrated-20270102` for the first isolated rollout; change to `main` only after review/merge |
| Framework preset | Vite |
| Root directory | `/` |
| Build command | `bun install --frozen-lockfile && bun run build` |
| Build output directory | `dist` |
| Bun version | `1.4.3` (`BUN_VERSION` environment variable) |

The repository's committed `bun.lock` is the dependency source of truth. Use Bun 1.4.3 and frozen-lockfile installs so Cloudflare builds reproduce the tested dependency graph. The GitHub Actions workflow `.github/workflows/cloudflare-pages-check.yml` runs the TypeScript check and production Vite build on changes to the frontend.

The repository's `public/_redirects` is copied into `dist` by Vite and enables
client-side SPA routes such as `/customer-display` and `/phone-scanner`.
The `public/_headers` file adds basic browser security headers.

## Firebase configuration

The current client configuration is read from the repository's existing
`firebase-applet-config.json`. Keep its Firebase project and Firestore database
IDs unchanged for this migration.

After the Pages deployment creates its hostname:

1. Open Firebase Console → Authentication → Settings → Authorized domains.
2. Add the exact Cloudflare Pages hostname (and later the custom domain, if used).
3. Keep the existing Firebase `authDomain` and Google OAuth redirect handler.
4. Verify Google sign-in, Firestore reads/writes, Storage, and callable Functions
   against the intended Firebase project before production use.

Do not put service-account JSON, private keys, payment secrets, webhook secrets,
or other server credentials in `VITE_*` variables or in the browser bundle.

## Important backend compatibility check

Cloudflare Pages static hosting does **not** run the repository's Node/Express
`server.ts`. That file currently registers:

- `/api/v1/*` authenticated SaaS billing and commission endpoints; and
- `/api/v1/online-orders/*` online-order webhook endpoints.

Those endpoints must remain on a trusted server runtime or be deliberately
migrated to Firebase Cloud Functions / Cloudflare Workers before they can be
served from the Pages hostname. Do not silently route these paths to
`index.html`, and do not expose Firebase Admin/service credentials in the
frontend. No API origin is configured here because the repository does not yet
identify a verified production API origin.

## Release verification

Before treating the Pages deployment as production-ready:

- Confirm the GitHub Actions `Cloudflare Pages build verification` workflow passes.\n- Confirm the Pages build completes with `bun install --frozen-lockfile && bun run build`.
- Open the root route and refresh `/customer-display` and `/phone-scanner`.
- Verify Google sign-in on desktop and mobile, including the redirect return.
- Verify Firestore access and existing Firebase callable functions.
- Check browser network requests for failed `/api/v1/*` calls. Billing and online
  order API paths remain a release blocker until their server runtime is connected.
- Do not delete, disable, or change the existing Firebase project or database.
