# Journeys (entry -> completion, with hand-offs)

| ID | Journey | Roles | Steps and hand-offs | Downstream output checked |
|---|---|---|---|---|
| J1 | Visitor browses the website | public | any page -> nav -> request a quote | 32 pages 200, one h1, no overflow at 4 widths, axe WCAG AA clean, noindex |
| J2 | Visitor sends an enquiry before launch | public | form -> validation -> local brief download | brief file named, status says "not sent"; `POST /api/enquiry` returns 503, never a false success |
| J3 | Website enquiry reaches the CRM (sandbox) | public -> office | form -> inbox key -> Leads, with UTM | lead row, Outlook auto-reply draft, Slack #leads post |
| J4 | Lead to paid inspection | office, inspector | lead -> convert (customer, site, job) -> Xero quote -> Outlook booking -> site reply -> findings + photos -> submit -> approve -> Xero invoice -> paid | bays updated on register, next due date set, report email draft, invoice PAID; state re-read after every reload |
| J5 | Corrective repair to paid | office, customer, sub | amber/red findings -> corrective actions -> repair quote -> portal -> customer approval -> assign insured sub -> complete -> invoice -> paid | bays back to green, Xero quote + invoice drafts, work order email, calendar event |
| J6 | Customer portal | customer | sign in as customer -> own sites, reports, quotes -> approve quote / report damage | sees own records only; other customers' jobs and all staff pages refused |
| J7 | Subcontractor portal | sub | own repair jobs -> complete | other subs' jobs and staff pages refused |
| J8 | Inspector field day | inspector | My inspections -> job -> findings, photos, red call -> submit | cannot approve, invoice, see leads or customers |
| J9 | Persistence and return | all | work -> reload -> switch role -> switch back -> reload; corrupt saved data | work unchanged; corrupt data recovers to the sample business |
| J10 | Live enquiry in production | public | form -> Turnstile -> Resend -> office inbox | BLOCKED: launch not approved (endpoint 503 by design) |
| J11 | Real Xero / Microsoft 365 / Slack | office | the J3–J5 outbox items sent for real | BLOCKED: sandbox simulates them; real adapters are in open PR 6 and need accounts |

Before / during / after each interaction is enforced by the job's stage rules (e.g. findings locked until the site reply is
recorded, approval only by owner or office, repair booking only after customer approval and current sub insurance).
