# RACKVANT website on Cloudflare Pages

This folder holds the Cloudflare side of the website: Pages Functions for the two public forms and a
`wrangler.toml` with **no secrets** (the account ID is a placeholder).

| Path | What it does |
| --- | --- |
| `functions/api/enquiry.js` | `POST /api/enquiry`: quote / callback enquiry from the website form |
| `functions/api/booking.js` | `POST /api/booking`: provisional online booking (date + half-hour slot) |
| `functions/_lib/edge.js` | Shared checks: origin, JSON size cap, honeypot, field validation, Privacy Act consent, Turnstile, rate limit, signed forward to the CRM |
| `test/*.test.mjs` | Unit tests (`node --test cloudflare/test/*.test.mjs`, no network, no packages) |

Both functions **forward** a valid submission to `CRM_WEBHOOK_URL` (HTTPS only) with an
`X-Rackvant-Signature: sha256=<HMAC>` header so the CRM can reject forged posts. They store nothing.
UTM source/medium/campaign, referrer and landing page are passed through so the CRM keeps attribution.
Bookings are always *provisional*: the office confirms them against the live Outlook calendar.

## Deploy the Astro site

1. Cloudflare dashboard → Workers & Pages → Create → Pages → connect the Git repository.
2. Build command `npm ci && npm run build`, output directory `dist`, root directory `/`.
   Set `NODE_VERSION=24` (matches `package.json` engines).
3. Functions: Pages looks for `functions/` next to the build root. Either move `cloudflare/functions`
   to `/functions` in the deploy branch, or deploy from this folder with Wrangler:
   ```sh
   npm run build            # in the repo root, produces dist/
   cd cloudflare && npx wrangler pages deploy ../dist --project-name rackvant-website
   ```
4. Secrets (never in git): `wrangler pages secret put TURNSTILE_SECRET_KEY`, `CRM_WEBHOOK_URL`,
   `CRM_WEBHOOK_SECRET`. Set `PUBLIC_SITE_URL` to the real origin. Until all are set the functions
   return **503** and send nothing.
5. Turnstile: create a widget for the domain, put the site key in `PUBLIC_TURNSTILE_SITE_KEY` at build
   time and use actions `inspection_enquiry` / `inspection_booking`.
6. Rate limits: add a WAF rate-limiting rule on `/api/*` (for example 5 requests per minute per IP,
   block for 10 minutes). Optionally enable the `FORM_LIMITER` binding in `wrangler.toml` for a second,
   per-form check (the code returns 429 with `Retry-After`).
7. Security headers: copy the headers from `vercel.json` into a `public/_headers` file
   (Cloudflare Pages reads `_headers`), and the redirects into `public/_redirects`.
8. DNS: add the custom domain in Pages; Cloudflare issues the certificate. Keep the `.invalid`
   sandbox domains out of production.

## Privacy (AU Privacy Act APPs / NZ Privacy Act 2020)

The forms require a consent tick linked to the privacy notice (APP 5 collection notice). The functions
log nothing personal; the CRM is the system of record. Do not add analytics that capture form fields.
