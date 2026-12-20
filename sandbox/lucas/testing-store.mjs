import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { assistantContext, suggestNextStep } from './coordination.mjs';

const demo = {
  reference: 'DEMO-001',
  title: 'Pallet racking inspection',
  customer: 'Example Warehouse Pty Ltd',
  site: 'Training warehouse, Brisbane',
  contact: 'Casey Tester',
  stage: 'enquiry',
  quote: null,
  booking: null,
  acknowledgement: null,
  findings: [],
  approval: null,
  invoice: null,
  activity: [],
  holdUps: [],
  updates: [],
};

export const testUsers = {
  office: { id: 'office', org: 'rackwise-demo', label: 'Rackwise reviewer', reviewer: true },
  inspector: { id: 'inspector', org: 'rackwise-demo', label: 'Assigned inspector', reviewer: false },
  other: { id: 'other', org: 'other-demo', label: 'Other fictional business', reviewer: true },
};

export class WorkflowError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireRule(condition, message, status = 409) {
  if (!condition) throw new WorkflowError(status, message);
}

function requiredText(value, label, limit) {
  const text = typeof value === 'string' ? value.trim() : '';
  requireRule(text && text.length <= limit, `Enter ${label} (up to ${limit} characters).`, 400);
  return text;
}

function dataUrlType(type, data) {
  if (type === 'image/png') return data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (type === 'image/jpeg') return data[0] === 255 && data[1] === 216 && data[2] === 255;
  return type === 'image/webp' && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP';
}

const actionLabels = {
  quote: 'Quote draft saved', book: 'Inspection booking saved', acknowledge: 'Written reply recorded',
  finding: 'Finding captured', notify: 'Red-finding conversation recorded', submit: 'Report submitted for review',
  approve: 'Human review approved', invoice: 'Unsent invoice draft saved', reset: 'Fictional job reset',
};

function record(job, user, label, at, detail) {
  job.activity ??= [];
  job.activity.push({ id: randomUUID(), label, at, by: user.label, detail });
}

export function openTestingStore(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 2000;
    CREATE TABLE IF NOT EXISTS jobs (
      reference TEXT PRIMARY KEY, organisation TEXT NOT NULL, assignee TEXT NOT NULL, payload TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS photos (
      id TEXT PRIMARY KEY, job TEXT NOT NULL REFERENCES jobs(reference) ON DELETE CASCADE,
      content_type TEXT NOT NULL, data BLOB NOT NULL
    ) STRICT;
    INSERT OR IGNORE INTO jobs VALUES ('DEMO-001', 'rackwise-demo', 'inspector', '{}');
  `);
  db.prepare("UPDATE jobs SET payload = ? WHERE reference = ? AND payload = '{}'").run(JSON.stringify(demo), demo.reference);

  const findJob = db.prepare(`SELECT payload FROM jobs WHERE reference = ? AND organisation = ? AND (? = 1 OR assignee = ?)`);
  const saveJob = db.prepare('UPDATE jobs SET payload = ? WHERE reference = ? AND organisation = ?');
  const insertPhoto = db.prepare('INSERT INTO photos VALUES (?, ?, ?, ?)');
  const deletePhoto = db.prepare('DELETE FROM photos WHERE id = ? AND job = ?');
  const findPhoto = db.prepare(`
    SELECT p.content_type, p.data FROM photos p JOIN jobs j ON p.job = j.reference
    WHERE p.id = ? AND j.organisation = ? AND (? = 1 OR j.assignee = ?)
  `);

  function get(user, reference = demo.reference) {
    const row = findJob.get(reference, user.org, Number(user.reviewer), user.id);
    return row ? JSON.parse(row.payload) : null;
  }

  function update(user, reference, change) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const job = get(user, reference);
      requireRule(job, 'Job not found.', 404);
      change(job);
      saveJob.run(JSON.stringify(job), reference, user.org);
      db.exec('COMMIT');
      return job;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function change(user, reference, action, values) {
    const now = new Date().toISOString();
    return update(user, reference, job => {
      if (['quote', 'book', 'acknowledge', 'approve', 'invoice', 'reset', 'simulate-update'].includes(action)) {
        requireRule(user.reviewer, 'Only the Rackwise reviewer can do this.', 403);
      }

      switch (action) {
        case 'quote': {
          requireRule(job.stage === 'enquiry', 'A quote is already recorded.');
          const description = requiredText(values.scope, 'a scope', 240);
          requireRule(Number.isSafeInteger(values.amountCents) && values.amountCents > 0 && values.amountCents <= 1_000_000_000,
            'Enter a valid fictional quote amount.', 400);
          job.quote = { id: 'TEST-Q-001', description, amountCents: values.amountCents, state: 'DRAFT', simulated: true };
          job.stage = 'quoted';
          break;
        }
        case 'book': {
          requireRule(['quoted', 'booked'].includes(job.stage), 'A draft quote is required before booking.');
          const at = requiredText(values.at, 'an inspection date and time', 16);
          requireRule(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at) && Number.isFinite(Date.parse(`${at}:00+10:00`)) &&
            new Date(`${at}:00Z`).toISOString().slice(0, 16) === at, 'Enter a valid date and time.', 400);
          job.booking = { id: 'TEST-CAL-001', at, timezone: 'Australia/Brisbane', simulated: true };
          job.stage = 'booked';
          break;
        }
        case 'acknowledge':
          requireRule(job.stage === 'booked', 'Book the inspection before recording the reply.');
          job.acknowledgement = { reply: requiredText(values.reply, 'the fictional written reply', 1000), recordedAt: now };
          break;
        case 'finding':
          requireRule(job.stage === 'booked' && job.acknowledgement, 'Record the written acknowledgement before capturing evidence.');
          requireRule(['green', 'amber', 'red'].includes(values.risk), 'Choose a risk classification.', 400);
          requireRule(job.findings.length < 50, 'This local test job supports up to 50 findings.');
          job.findings.push({
            id: randomUUID(), location: requiredText(values.location, 'the rack location', 100),
            description: requiredText(values.description, 'a description', 400), risk: values.risk,
            photo: null, notice: null, createdAt: now,
          });
          break;
        case 'notify': {
          requireRule(job.stage === 'booked', 'Notifications are recorded before review.');
          const finding = job.findings.find(item => item.id === values.finding);
          requireRule(finding?.risk === 'red', 'A red finding is required.', 400);
          if (finding.notice) return;
          finding.notice = { recordedAt: now, followUp: `Draft only: Rackwise discussed the red finding at ${finding.location} with ${job.contact}.` };
          break;
        }
        case 'submit':
          requireRule(job.stage === 'booked' && job.acknowledgement, 'Complete the site-preparation record first.');
          requireRule(job.findings.length && job.findings.every(item => item.photo), 'Attach a photo to every finding before review.');
          requireRule(job.findings.every(item => item.risk !== 'red' || item.notice), 'Record the client notification for every red finding.');
          job.stage = 'review';
          break;
        case 'approve':
          requireRule(job.stage === 'review', 'Submit the report for review before approval.');
          job.approval = { by: user.label, at: now };
          job.stage = 'approved';
          break;
        case 'invoice':
          if (job.invoice) return;
          requireRule(job.stage === 'approved', 'A human must approve the report before drafting an invoice.');
          job.invoice = { id: 'TEST-INV-001', quoteId: job.quote.id, amountCents: job.quote.amountCents, state: 'DRAFT', sent: false, simulated: true };
          job.stage = 'invoiced';
          break;
        case 'hold': {
          const note = requiredText(values.note, 'the reason for the hold-up', 240);
          job.holdUps ??= [];
          job.holdUps.push({ id: randomUUID(), note, openedAt: now, by: user.label, resolvedAt: null });
          return record(job, user, 'Hold-up recorded', now, note);
        }
        case 'resolve-hold': {
          const hold = job.holdUps?.find(item => item.id === values.id);
          requireRule(hold, 'Hold-up not found.', 404);
          if (hold.resolvedAt) return;
          hold.resolvedAt = now;
          return record(job, user, 'Hold-up resolved', now, hold.note);
        }
        case 'draft-update': {
          requireRule(['Slack', 'Outlook'].includes(values.channel), 'Choose Slack or Outlook.', 400);
          const message = requiredText(values.message, 'an internal update', 800);
          job.updates ??= [];
          if (job.updates.some(item => item.channel === values.channel && item.message === message && !item.receipt)) return;
          job.updates.push({ id: randomUUID(), channel: values.channel, message, createdAt: now, receipt: null });
          return record(job, user, `${values.channel} update drafted`, now);
        }
        case 'simulate-update': {
          const draft = job.updates?.find(item => item.id === values.id);
          requireRule(draft, 'Update not found.', 404);
          if (draft.receipt) return;
          draft.receipt = {
            id: `TEST-${draft.id}`, at: now, result: draft.channel === 'Slack' ? 'Simulated Slack post' : 'Simulated unsent Outlook draft',
          };
          return record(job, user, draft.receipt.result, now);
        }
        case 'local-assistant':
          job.assistant = { text: suggestNextStep(assistantContext(job)), source: 'Local test guidance', at: now };
          return record(job, user, 'Local handoff suggestion prepared', now);
        case 'reset':
          db.prepare('DELETE FROM photos WHERE job = ?').run(reference);
          Object.assign(job, structuredClone(demo), { assistant: null, floorPlan: null });
          break;
        default:
          throw new WorkflowError(404, 'Action not found.');
      }
      record(job, user, actionLabels[action], now);
    });
  }

  function attach(user, reference, findingId, type, data) {
    return update(user, reference, job => {
      requireRule(job.stage === 'booked', 'Photos can be added before report review.');
      const finding = job.findings.find(item => item.id === findingId);
      requireRule(finding, 'Finding not found.', 404);
      requireRule(dataUrlType(type, data), 'Attach a PNG, JPEG or WebP photo.', 415);
      if (finding.photo) deletePhoto.run(finding.photo, reference);
      const id = randomUUID();
      insertPhoto.run(id, reference, type, data);
      finding.photo = id;
      record(job, user, 'Finding photo saved', new Date().toISOString(), finding.location);
    });
  }

  function saveModelSuggestion(user, reference, priorEvent, text) {
    return update(user, reference, job => {
      requireRule(user.reviewer, 'Only the Rackwise reviewer can request a model draft.', 403);
      requireRule(job.activity?.at(-1)?.id === priorEvent, 'The job changed. Check the updates before requesting another draft.');
      const now = new Date().toISOString();
      job.assistant = { text, source: 'BYOK AI draft', at: now };
      record(job, user, 'AI handoff draft prepared', now);
    });
  }

  return {
    get, change, attach, saveModelSuggestion,
    photo: (user, id) => findPhoto.get(id, user.org, Number(user.reviewer), user.id),
    close: () => db.close(),
  };
}
