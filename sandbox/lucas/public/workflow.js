const $ = id => document.getElementById(id);
const stages = [['enquiry', 'Enquiry'], ['quoted', 'Quote draft'], ['booked', 'Inspection'],
  ['review', 'Report review'], ['approved', 'Approved report'], ['invoiced', 'Unsent invoice draft']];
const money = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const dateTime = new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Australia/Brisbane' });
let job;
let user;
let action;
let busy = false;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label, run) {
  const control = el('button', label, 'secondary');
  control.type = 'button';
  control.onclick = run;
  return control;
}

function field(name, label, type, value = '') {
  const wrapper = el('label', label);
  const input = el(type === 'textarea' ? 'textarea' : 'input');
  if (type !== 'textarea') input.type = type;
  input.name = name;
  input.value = value;
  input.required = true;
  if (type === 'number') { input.min = '0.01'; input.step = '0.01'; }
  wrapper.append(input);
  return wrapper;
}

function riskField() {
  const label = el('label', 'Risk classification');
  const select = el('select');
  select.name = 'risk';
  for (const colour of ['Green', 'Amber', 'Red']) select.add(new Option(colour, colour.toLowerCase()));
  label.append(select);
  return label;
}

function displayAction(title, text, selected, label, fields = []) {
  $('action-title').textContent = title;
  $('action-body').textContent = text;
  $('workflow-form').hidden = !selected;
  $('workflow-fields').replaceChildren(...fields);
  $('save-action').textContent = label ?? 'Save';
  action = selected;
}

function renderAction() {
  $('submit-report').hidden = true;
  if (!user.reviewer && job.stage !== 'booked') {
    return displayAction('Assigned inspection', 'The Rackwise reviewer handles quotes, appointments, approvals and invoices.');
  }

  switch (job.stage) {
    case 'enquiry':
      return displayAction('Prepare quote draft', 'Set a fictional scope and amount.', 'quote', 'Save quote draft', [
        field('scope', 'Scope', 'text', 'Visual inspection and branded report'), field('amount', 'Test amount (AUD)', 'number', '180.00'),
      ]);
    case 'quoted':
      return displayAction('Book the inspection', 'Save a simulated Outlook booking in Brisbane time.', 'book', 'Save booking', [
        field('at', 'Inspection date and time', 'datetime-local'),
      ]);
    case 'booked':
      if (!job.acknowledgement) {
        return displayAction('Record written acknowledgement', 'Save a fictional client reply before capturing findings.',
          user.reviewer ? 'acknowledge' : null, 'Save reply', [field('reply', 'Written reply', 'textarea', 'Example reply: We have read the site-preparation instructions.')]);
      }
      $('submit-report').hidden = !job.findings.length;
      return displayAction('Add a finding', 'Record a fictional observation and attach its photo below.', 'finding', 'Save finding', [
        field('location', 'Rack, bay and beam level', 'text'), field('description', 'Finding description', 'textarea'), riskField(),
      ]);
    case 'review':
      return displayAction('Approve the report', 'Review every finding, photo and recorded red notification.', 'approve', 'Approve report');
    case 'approved':
      return displayAction('Create invoice draft', 'Use the same quote amount and keep the draft unsent.', 'invoice', 'Create unsent draft');
    default:
      return displayAction('Test job complete', 'One simulated draft is saved in Lucas. No invoice was created in Xero.');
  }
}

function card(title, text) {
  const content = el('article', null, 'card evidence-card');
  content.append(el('h2', title), el('p', text));
  return content;
}

function formatTime(iso) { return dateTime.format(new Date(iso)); }

function findingRow(finding) {
  const row = el('div', null, 'finding-row');
  row.append(el('h3', finding.location), el('p', finding.description), el('span', finding.risk, `risk ${finding.risk}`));
  if (finding.photo) {
    const photo = el('img');
    photo.src = `/api/photos/${finding.photo}`;
    photo.alt = `Fictional evidence for ${finding.location}`;
    row.append(photo);
  }
  if (job.stage === 'booked') {
    const upload = el('input');
    upload.type = 'file';
    upload.accept = 'image/png,image/jpeg,image/webp';
    upload.setAttribute('aria-label', `Attach photo for ${finding.location}`);
    upload.onchange = () => { if (upload.files[0]) savePhoto(finding.id, upload.files[0]); };
    row.append(upload, button('Attach sample photo', async () => {
      const photo = await samplePhoto();
      if (photo) await savePhoto(finding.id, photo);
      else showError('The sample photo could not be prepared.');
    }));
    if (finding.risk === 'red' && !finding.notice) {
      row.append(button('Record simulated client notification', () => saveAction('notify', { finding: finding.id })));
    }
  }
  if (finding.notice) row.append(el('p', `${finding.notice.followUp} · Recorded ${formatTime(finding.notice.recordedAt)}`));
  return row;
}

function renderDetails() {
  const cards = [];
  if (job.quote) cards.push(card('Quote draft', `${job.quote.id} · ${job.quote.description} · ${money.format(job.quote.amountCents / 100)} · Simulated`));
  if (job.booking) cards.push(card('Inspection booking', `${job.booking.at.replace('T', ' at ')} Brisbane time · Simulated event ${job.booking.id}`));
  if (job.acknowledgement) cards.push(card('Written acknowledgement', `${job.acknowledgement.reply} · Recorded ${formatTime(job.acknowledgement.recordedAt)}`));
  if (job.findings.length) {
    const report = card('Rackwise inspection report', job.approval ? `Approved by ${job.approval.by} at ${formatTime(job.approval.at)}` : 'Draft · awaiting human approval');
    report.classList.add('report-card');
    report.append(...job.findings.map(findingRow));
    if (job.approval) report.append(button('Print approved report', () => window.print()));
    cards.push(report);
  }
  if (job.invoice) cards.push(card('Unsent invoice draft', `${job.invoice.id} · ${money.format(job.invoice.amountCents / 100)} · DRAFT · Simulated`));
  $('job-detail').replaceChildren(...cards);
}

function coordinationForm(fields, label, submit) {
  const form = el('form');
  const inputs = el('div', null, 'form-fields');
  inputs.append(...fields);
  const saveButton = el('button', label, 'secondary');
  saveButton.type = 'submit';
  form.append(inputs, saveButton);
  form.onsubmit = event => {
    event.preventDefault();
    submit(Object.fromEntries(new FormData(form)));
  };
  return form;
}

function renderCoordination() {
  const activity = card('Activity timeline', 'Job events are timestamped in Brisbane time.');
  const events = el('ol', null, 'activity-list');
  for (const item of (job.activity ?? []).slice().reverse()) {
    const entry = el('li');
    const stamp = el('time', formatTime(item.at));
    stamp.dateTime = item.at;
    entry.append(el('strong', item.label), el('p', item.detail), stamp, el('span', ` · ${item.by}`));
    events.append(entry);
  }
  activity.append(events);

  const holdUps = card('Hold-ups', 'Record the reason when work is waiting. Resolve it when work can resume.');
  holdUps.append(coordinationForm([field('note', 'Reason for hold-up', 'text')], 'Record hold-up', values => saveAction('hold', values)));
  for (const hold of (job.holdUps ?? []).filter(item => !item.resolvedAt)) {
    const item = el('div', null, 'coordination-item');
    item.append(el('p', `${hold.note} · Open since ${formatTime(hold.openedAt)}`),
      button('Resolve hold-up', () => saveAction('resolve-hold', { id: hold.id })));
    holdUps.append(item);
  }

  const assistant = card('Handoff assistant', 'Review the suggested next step. The assistant cannot approve work or send updates.');
  assistant.append(button('Suggest next step', () => saveAction('local-assistant')));
  if (user.reviewer) assistant.append(button('Request BYOK draft', () => saveAction('model-assistant')));
  if (job.assistant) assistant.append(el('p', job.assistant.text),
    el('p', `${job.assistant.source} · ${formatTime(job.assistant.at)}`, 'note'));

  const updates = card('Slack and email updates', 'Draft an internal update, then review the simulated delivery record. The Outlook draft stays unsent.');
  const channel = el('label', 'Update channel');
  const channelSelect = el('select');
  channelSelect.name = 'channel';
  for (const name of ['Slack', 'Outlook']) channelSelect.add(new Option(name));
  channel.append(channelSelect);
  updates.append(coordinationForm([channel, field('message', 'Internal update', 'textarea', job.assistant?.text)],
    'Save update draft', values => saveAction('draft-update', values)));
  for (const draft of (job.updates ?? []).slice().reverse()) {
    const item = el('div', null, 'coordination-item');
    item.append(el('h3', `${draft.channel} draft`), el('p', draft.message),
      el('p', `Saved ${formatTime(draft.createdAt)}`, 'note'));
    if (draft.receipt) item.append(el('p', `${draft.receipt.result} · ${formatTime(draft.receipt.at)}`));
    else if (user.reviewer) item.append(button(draft.channel === 'Slack' ? 'Simulate Slack post' : 'Simulate Outlook draft',
      () => saveAction('simulate-update', { id: draft.id })));
    updates.append(item);
  }
  $('job-coordination').replaceChildren(holdUps, assistant, updates, activity);
}

function renderJob() {
  $('test-role').value = user?.id ?? '';
  $('job-workspace').hidden = !job;
  $('job-empty').hidden = !!job;
  if (!job) {
    $('job-empty-title').textContent = user ? 'No inspections available' : 'Choose a test role to begin';
    $('job-empty-description').textContent = user ? 'This fictional business cannot access the Rackwise test job or its photos.' : 'Select Rackwise reviewer to start the inspection test.';
    $('job-detail').replaceChildren();
    $('job-coordination').replaceChildren();
    return;
  }
  for (const name of ['reference', 'title', 'customer', 'site', 'contact']) $(`job-${name}`).textContent = job[name];
  const current = stages.findIndex(([name]) => name === job.stage);
  $('job-stage').textContent = stages[current][1];
  $('job-steps').replaceChildren(...stages.map(([, label], index) => {
    const item = el('li', label, index < current ? 'complete' : null);
    if (index === current) item.setAttribute('aria-current', 'step');
    return item;
  }));
  $('reset').hidden = !user.reviewer || job.stage === 'enquiry';
  renderAction();
  renderDetails();
  renderCoordination();
}

async function post(path, body, contentType) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': contentType ?? 'application/json', 'X-Lucas-Intent': 'test-workflow' },
    body: contentType ? body : JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Could not save.');
  return result;
}

function showError(message = '') {
  $('job-error').textContent = message;
  $('job-error').hidden = !message;
}

async function save(change) {
  if (busy) return;
  busy = true;
  $('test-role').disabled = true;
  showError();
  try {
    const result = await change();
    job = result.job;
    user = result.user ?? user;
    renderJob();
  } catch (error) {
    $('test-role').value = user?.id ?? '';
    showError(error instanceof TypeError ? 'The change wasn’t saved. Reconnect and try again.' : error.message);
  } finally {
    busy = false;
    $('test-role').disabled = false;
  }
}

const saveAction = (name, values = {}) => save(() => post(`/api/jobs/${job.reference}/actions`, { ...values, action: name }));
const savePhoto = (id, photo) => save(() => post(`/api/jobs/${job.reference}/photos/${id}`, photo, photo.type || 'application/octet-stream'));

function samplePhoto() {
  const image = el('canvas');
  image.width = 480;
  image.height = 300;
  const ctx = image.getContext('2d');
  ctx.fillStyle = '#e0ebe2'; ctx.fillRect(0, 0, 480, 300);
  ctx.fillStyle = '#235340';
  for (const position of [75, 400]) ctx.fillRect(position, 40, 14, 215);
  ctx.fillStyle = '#efba35';
  for (const height of [80, 141, 202]) ctx.fillRect(89, height, 311, 12);
  ctx.fillStyle = '#235340'; ctx.font = 'bold 18px sans-serif';
  ctx.fillText('FICTIONAL TRAINING EVIDENCE', 75, 277);
  return new Promise(resolve => image.toBlob(resolve, 'image/png'));
}

export function initialiseWorkflow(initialJob, initialUser) {
  job = initialJob;
  user = initialUser;
  renderJob();
  $('test-role').disabled = false;
  $('test-role').onchange = event => save(() => post('/api/testing/role', { role: event.target.value }));
  $('composio-check').onclick = async () => {
    const result = $('composio-result');
    $('composio-check').disabled = true;
    result.textContent = 'Checking catalog…';
    try {
      const check = await post('/api/testing/composio', {});
      result.textContent = [check.message, ...check.tools.map(tool => `${tool.name}: ${tool.status}`)].join(' ');
    } catch (error) {
      result.textContent = error.message;
    } finally {
      $('composio-check').disabled = false;
    }
  };
  $('workflow-form').onsubmit = event => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (action === 'quote') fields.amountCents = Math.round(Number(fields.amount) * 100);
    saveAction(action, fields);
  };
  $('submit-report').onclick = () => saveAction('submit');
  $('reset').onclick = () => {
    if (window.confirm('Reset this fictional job and its saved evidence?')) saveAction('reset');
  };
  const showConnection = () => { $('offline-warning').hidden = navigator.onLine; };
  window.addEventListener('offline', showConnection);
  window.addEventListener('online', showConnection);
  showConnection();
}
