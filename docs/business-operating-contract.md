# RackVant business operating contract — 2026-12-13

Status: working engineering baseline; confirmed directions separated from proposed implementations. Read alongside business-requirements-recovery.md. Owner Mario Conde; development Unite-Group Nexus. Source: Phill's explicit 13 December direction; recovered summary of Mario's 9 December correspondence (original email and full Grill-Me transcript still to reconcile). No commercial terms implied.

## Confirmed scope and limits
Visual competent-person pallet racking inspections, AS 4084.2:2023 as identified by Mario, green/amber/red classification, photos, corrective actions. Supply/coordinate installations, additions, replacements, dismantling and relocation through insured subcontractors. Exclude engineering design, certification, load-capacity determination, foundations and broad WHS audits; route engineering to competent manufacturers/designers/engineers. Verify applicable AU/NZ rules and technical criteria before publishing or implementing classifications. AU/NZ coverage is intended, not proof of regional capacity. Preserve existing RackVant site, RestoreAssist white-label direction and Lucas rehearsal. BYOK is mandatory per Phill; exact providers and commercial limits remain open.

## Proposed implementation backlog (not represented as Mario-approved)
| ID | Priority | Deliverable | Acceptance evidence |
|---|---|---|---|
| RV-M01 | P0 | Align website service pages and quote journeys with confirmed scope | Reviewed copy, no unsupported credentials, working mobile/desktop enquiry preview |
| RV-M02 | P1 | Organic marketing: warehouse/facility managers, logistics and multi-site operators; service pages, educational posts, referral partners, consented lead nurture | Approved content calendar, source attribution, lead-to-quote metrics; no fabricated claims or unsolicited campaigns |
| RV-C01 | P0 | Map existing RestoreAssist tenant/customer/site/job/report capabilities before reuse | Exact source paths, tested tenant boundary, gap matrix; no duplicate CRM without evidence |
| RV-C02 | P0 | Enquiry → customer/site → quotation → acceptance → booking → inspection → reviewed report → invoice → reminder | Synthetic end-to-end acceptance, idempotent records, error recovery, permission checks |
| RV-C03 | P1 | Four proposed dashboards: owner, inspector, customer, administration | Role-specific workflows, mobile and accessibility review, no cross-tenant data |
| RV-A01 | P1 | Inspection evidence, asset register, corrective-action tracking and recurring inspections | Traceable asset IDs, photo evidence, versioned reviewed reports, reminder opt-in |
| RV-A02 | P1 | Subcontractor coordination, installation/relocation jobs and approvals | Insurance/competence records, assignment, scope and approval history |
| RV-A03 | P2 | Lucas, accounting and communications integrations | Sandbox fixtures first, owner approval, no simulated results described as live; provider readiness unconfirmed |
| RV-B01 | P0 | BYOK foundation | Tenant-owned provider credentials via secure server-side secret storage; no keys in client bundle, logs, GitHub or prompts; least privilege, rotation/revocation, masked status; test with mocks |
| RV-B02 | P0 | BYOK cost and failure controls | No platform-funded fallback; explicit owner consent and usage limits; per-tenant usage attribution, disable on missing/revoked key, deterministic non-AI workflow where feasible; tests for isolation and failure |

## Marketing operating proposal
Position independent visual inspection, evidence-linked findings and corrective-action visibility; avoid certification or guaranteed compliance language. Start organic educational content, direct relationship building and referral opportunities; no paid campaigns or external sending without approval. Track qualified enquiries, quotes issued, acceptance rate, booked jobs, revenue and repeat inspection conversion. Pricing and marketing budget require recovered owner evidence.

## Release order
P0: recover exact Grill-Me and commercial evidence, verify existing implementation, scope-correct site, BYOK and core CRM vertical slice. P1: owner pilot with synthetic records then explicitly approved real pilot. P2: integrations and optional features once verified. Preserve production gates; keep private records out of deployment assets. No credentials, paid usage, external communications, production deployment or protected merge authorized by this document. Independent review required; actual Astra/Opus connection not verified. Do not claim implementation from this contract.

## Owner decisions still missing
Exact pricing/GST, service agreements, insurance, inspection template/classification criteria, legal identity, domain, contact, marketing channels and budget, add-on catalogue and charges, CRM access roles, BYOK providers/billing limits and privacy terms, Microsoft 365/Xero readiness, Lucas authority and report approver. Reuse original answers before requesting any new decision.
