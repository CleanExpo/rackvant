# RACKVANT website

Business owner: **Mario Conde**. Software development: **Unite-Group Nexus**.

An isolated Astro website project for RACKVANT. Includes 31 authored routes, a custom 404, a printable worksheet, service/location/industry landing pages, four pillar guides and four supporting guides. Approved warehouse imagery, exact sticker artwork and the Holden brand film/narration are included.

## Local development

Use Node.js 24 and npm:

```sh
npm ci
npm run dev
npm run build
npm test
npm run preview
```

Preview listens on http://127.0.0.1:4321. The source ZIP does not include node_modules or generated dist; build before preview. Browser verification requires `npx playwright install chromium`, then run `npm run test:browser` with the preview server running. `BROWSER_EXECUTABLE` supports a supplied Chromium executable for constrained environments.

## Vercel project

Created in the connected Unite-Group team on 11 October 2026.

- Dashboard: https://vercel.com/unite-group/rackvant
- Project ID: `prj_kZa0Vp0pFWZdkOcxwris5s3OwGA0`
- Team ID: `team_KMZACI5rIltoCRhAtGCXlxUf`
- Framework: Astro; Node 24; install `npm ci`; build `npm run build:vercel`; output `dist`; functions Sydney.
- Deployment protection is enabled for Vercel-hosted URLs.
- Private source repository: https://github.com/CleanExpo/rackvant. A protected Vercel preview is being configured; no custom domain or live enquiry service is enabled.
- The authenticated Vercel CLI verified all three release flags as false for development, preview and production on 11 October 2026. Preview enquiries remain closed.

The working directory has `.vercel/project.json` with this exact project mapping. That machine-local file is excluded from the source archive; restore it using the non-secret IDs above or explicitly link this project from the new directory. Do not link an existing unrelated project.

## Launch configuration

Copy `.env.example` to `.env.local` for local configuration; use Vercel Environment Variables for deployed values. Never commit credentials. `PUBLIC_*` values are shipped to the browser; server-only values must retain their private names.

| Variable | Purpose |
| --- | --- |
| PUBLIC_SITE_URL | Final approved HTTPS origin, no path |
| PUBLIC_LEGAL_NAME / PUBLIC_ABN | Verified Australian operator identity |
| PUBLIC_CONTACT_EMAIL / PUBLIC_CONTACT_PHONE | Public business contact; phone optional |
| PUBLIC_TURNSTILE_SITE_KEY | Live Cloudflare site key configured for the final hostname |
| TURNSTILE_SECRET_KEY | Private server validation key |
| RESEND_API_KEY | Private sending provider key |
| LEAD_FROM_EMAIL | Verified sender/domain |
| LEAD_TO_EMAIL | Confirmed monitored business inbox |
| PUBLIC_PRIVACY_RETENTION_DAYS | Operator-reviewed enquiry retention period; initial draft 90 |
| PUBLIC_SITE_LIVE | Enable public launch/search behaviour after approval |
| PUBLIC_SERVICE_READY | Enable genuine service offering after operational readiness |
| RACKVANT_LAUNCH_APPROVED | Owner acknowledgement of technical, legal and privacy review |

`npm run check:launch` reports missing configuration and exits unsuccessfully until configured. Production Vercel builds enforce this gate. Preview builds remain noindex, exclude public sitemap entries and close the submission endpoint. Default local builds are also prelaunch. The form creates a local brief in that state and explicitly says it was not sent.

Before changing release flags, establish actual contractor competence/technical review, insurance and service agreements; confirm brand/domain rights and legal identity; have technical and privacy/terms copy reviewed; verify the sender domain and Turnstile hostname; test a real approved submission and receipt; then validate the final deployment, DNS, HTTPS, 404, metadata, robots and sitemap. These checks cannot be replaced by setting a flag.

## Enquiry service

`api/enquiry.js` is a Vercel Node Web Standard function. Origin, consent, data sizes/formats, honeypot, Turnstile hostname/action and provider acceptance are enforced. Email is plain text, with a per-enquiry idempotency key. Provider failures preserve the form and never display successful submission. No database or analytics is configured; no attachment uploads are accepted. Provider logging/retention arrangements require operator review.

## Content and SEO

`src/data/pages.json` contains authored page data. `scripts/write-content.py` is the source authoring helper: update it if regenerating the data. Layouts provide unique titles/descriptions, canonical URLs, OpenGraph/Twitter metadata, Organization, WebSite, WebPage and BreadcrumbList schema. Guides add Article; live approved services add Service; About adds VideoObject and correct owner/developer roles. No fictitious reviews, credentials, branches or certification claims are included. Schema does not guarantee search features or ranking. Download/thank-you pages are noindex where appropriate.

The customer-facing service scope is Australia (all states and territories) and New Zealand (both islands), with no regional exclusions; the earlier South East Queensland city pages are retired and 301-redirect to `/australia/` via `vercel.json`. The site presents this as a business model, not an established contractor roster or a guaranteed response time: competent personnel, specialist requirements, safe access, travel and timing are agreed per proposal. Confirming actual inspection capacity and competent personnel for each claimed region is an outstanding pre-launch check, listed with the other external checks above. The records page describes a planned in-house workflow, not a delivered contractor SaaS platform. Website code is not the audit platform and does not certify racking or contractor competence. Technical content is general guidance and needs a competent reviewer before launch.

## Assets and accessibility

Images are AI-generated brand visuals and identified as illustrative. Stickers are supplied artwork and do not evidence an inspection. The brand film includes native controls, captions and a visible transcript; no autoplay. Inter font is locally hosted with its OFL licence. Source media and responsive image formats are included in public/. Image/voice commercial usage and brand rights should be checked against the connected account licences before publication. No fabricated documentary history is used.

Keyboard focus, skip links, labels, native validation, reduced motion, responsive navigation and print styles are included. Automated axe checks and responsive tests are evidence, not a guarantee of complete accessibility conformance; manual assistive-technology testing remains a launch check.

## Evidence

- `docs/site-verification.json`: generated HTML/schema/metadata/internal-reference checks.
- `docs/browser-verification.json`: browser/axe/responsive/interaction checks.
- `docs/dependency-audit.json`: dependency vulnerability snapshot.
- `docs/launch-readiness.json`: outstanding real launch configuration.
- `docs/vercel-project.json`: confirmed project identity.
- Tests use mocked security/email providers; they send no email.

The separately supplied `RACKVANT-Website-Preview.html` is a portable, offline design review with navigable routes and locally downloadable briefs. It is not the deployable source and has no submission backend. Recreate it after building with `python scripts/make-offline-preview.py`.

## Preview development

Use the `preview` branch for review changes. Vercel Git integration creates preview deployments from that branch. `main` remains the protected launch candidate; its production build gate requires approved launch configuration. No custom domain is connected.
