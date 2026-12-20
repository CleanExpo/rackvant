// Shared, pure Microsoft Graph mappers (v1.0): CRM bookings and emails -> Graph JSON bodies. No Node or browser
// built-ins, so the playground (growth.js) and the server adapter (integrations/graph/) use the same file.
//   sendMail      https://learn.microsoft.com/en-us/graph/api/user-sendmail   (POST /users/{id|upn}/sendMail -> 202)
//   create event  https://learn.microsoft.com/en-us/graph/api/user-post-events (POST /users/{id}/events -> 201;
//                 transactionId is a client-chosen id so Graph does not create a second event on a retry)
//   update event  https://learn.microsoft.com/en-us/graph/api/event-update     (PATCH /users/{id}/events/{id})
//   cancel event  https://learn.microsoft.com/en-us/graph/api/event-cancel     (POST .../events/{id}/cancel, body
//                 { comment }, 202, organizer only)
//   subscriptions https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks

export const TIME_ZONE = 'AUS Eastern Standard Time'; // Windows zone name, as Outlook stores it
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const recipients = list => (Array.isArray(list) ? list : [list]).filter(Boolean).map(a => {
  const address = typeof a === 'string' ? a : a.address;
  if (!EMAIL.test(address || '')) throw new Error(`"${address}" is not an email address.`);
  return { emailAddress: { address, ...(a.name ? { name: a.name } : {}) } };
});

// { subject, text | html, to, cc?, replyTo? } -> sendMail body
export function toGraphMail({ subject, text, html, to, cc, replyTo, saveToSentItems = true } = {}) {
  if (!subject) throw new Error('An email needs a subject.');
  const message = { subject: String(subject), body: html != null ? { contentType: 'HTML', content: String(html) } : { contentType: 'Text', content: String(text ?? '') }, toRecipients: recipients(to) };
  if (!message.toRecipients.length) throw new Error('An email needs at least one recipient.');
  if (cc) message.ccRecipients = recipients(cc);
  if (replyTo) message.replyTo = recipients(replyTo);
  return { message, saveToSentItems: !!saveToSentItems };
}

// A deterministic transactionId per CRM booking, so a retried create cannot double-book (Graph keeps it on
// the event). Graph's example uses a GUID; any client-unique string up to its limit works. Keep it short.
export const transactionIdFor = ref => `rackvant-${String(ref).replace(/[^A-Za-z0-9-]/g, '-')}`.slice(0, 64);

// { ref, subject, date 'YYYY-MM-DD', start 'HH:MM', end 'HH:MM', location, body, attendees[], tentative }
export function toGraphEvent(b = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date || '') || !/^\d{2}:\d{2}$/.test(b.start || '') || !/^\d{2}:\d{2}$/.test(b.end || '')) throw new Error('An event needs a date, start and end.');
  const ev = {
    subject: String(b.subject || 'RACKVANT booking'),
    body: { contentType: 'Text', content: String(b.body || '') },
    start: { dateTime: `${b.date}T${b.start}:00`, timeZone: b.timeZone || TIME_ZONE },
    end: { dateTime: `${b.date}T${b.end}:00`, timeZone: b.timeZone || TIME_ZONE },
    showAs: b.tentative ? 'tentative' : 'busy',
    allowNewTimeProposals: false,
  };
  if (b.location) ev.location = { displayName: String(b.location) };
  if (b.attendees?.length) ev.attendees = recipients(b.attendees).map(r => ({ ...r, type: 'required' }));
  if (b.ref) ev.transactionId = transactionIdFor(b.ref);
  return ev;
}
// PATCH body: only the fields that changed (Graph applies a partial update).
export function toGraphEventPatch(changes = {}) {
  const p = {};
  if (changes.subject) p.subject = String(changes.subject);
  if (changes.date && changes.start) p.start = { dateTime: `${changes.date}T${changes.start}:00`, timeZone: changes.timeZone || TIME_ZONE };
  if (changes.date && changes.end) p.end = { dateTime: `${changes.date}T${changes.end}:00`, timeZone: changes.timeZone || TIME_ZONE };
  if (changes.tentative != null) p.showAs = changes.tentative ? 'tentative' : 'busy';
  if (changes.body != null) p.body = { contentType: 'Text', content: String(changes.body) };
  if (changes.location) p.location = { displayName: String(changes.location) };
  return p;
}
export const toGraphCancel = comment => ({ comment: String(comment || 'Cancelled') });

// Change-notification subscription for new mail in a shared mailbox's inbox. clientState is a secret the
// receiver checks on every notification. Graph caps Outlook message subscriptions at 10,080 minutes (7 days);
// renew before expiry.
export function toGraphSubscription({ mailbox, notificationUrl, clientState, minutes = 4230, now = Date.now(), resource } = {}) {
  if (!/^https:\/\//.test(notificationUrl || '') && !/^http:\/\/(127\.0\.0\.1|localhost)/.test(notificationUrl || '')) throw new Error('notificationUrl must be https.');
  if (!clientState || String(clientState).length > 128) throw new Error('clientState is required (at most 128 characters).');
  return { changeType: 'created', notificationUrl, resource: resource || `users/${mailbox}/mailFolders('Inbox')/messages`, expirationDateTime: new Date(now + Math.min(minutes, 10080) * 60000).toISOString(), clientState: String(clientState) };
}
