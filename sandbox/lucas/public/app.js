import { initialiseWorkflow } from './workflow.js';

const byId = id => document.getElementById(id);
const providerCheck = byId('verify-provider');
let supportCommand = '';

function renderProvider(status) {
  byId('provider-status').textContent = status;
  providerCheck.disabled = status === 'Key required' || status === 'Verifying';
}

async function loadProject() {
  try {
    const response = await fetch('/api/project');
    if (!response.ok) throw new Error();
    const { project, job, user, providerStatus } = await response.json();

    const price = new Intl.NumberFormat('en-AU', { style: 'currency', currency: project.billing.currency, maximumFractionDigits: 0 });
    byId('maintenance-price').textContent = Number.isFinite(project.billing.maintenanceMonthly)
      ? `${price.format(project.billing.maintenanceMonthly)} / month`
      : 'Set separately';
    byId('maintenance-status').textContent = project.billing.maintenanceStatus;
    supportCommand = project.support.command ?? '';
    byId('support-status').textContent = project.support.spm === 'installed-local'
      ? 'The SPM planning skill is installed for Lucas. Phill can open the copied issue in a signed-in Claude Code session.'
      : 'Send test issues to Phill through your agreed contact.';
    byId('copy-issue').disabled = false;

    byId('vendors').replaceChildren(...project.billing.vendors.map(({ name, purpose, status }) => {
      const row = document.createElement('tr');
      for (const value of [name, purpose, status]) {
        row.insertCell().textContent = value;
      }
      return row;
    }));

    renderProvider(providerStatus);
    initialiseWorkflow(job, user);
  } catch {
    const error = byId('load-error');
    error.textContent = 'Lucas could not load the test workspace. Reload once the local server is running.';
    error.hidden = false;
  }
}

document.querySelectorAll('[data-section]').forEach(button => {
  button.addEventListener('click', () => {
    for (const choice of document.querySelectorAll('[data-section]')) {
      const selected = choice === button;
      if (selected) choice.setAttribute('aria-current', 'page');
      else choice.removeAttribute('aria-current');
      byId(choice.getAttribute('aria-controls')).hidden = !selected;
    }
  });
});

providerCheck.addEventListener('click', async () => {
  renderProvider('Verifying');
  try {
    const response = await fetch('/api/ai/verify', {
      method: 'POST',
      headers: { 'X-Lucas-Intent': 'verify-provider' },
    });
    if (!response.ok) throw new Error();
    const result = await response.json();
    renderProvider(result.providerStatus);
  } catch {
    renderProvider('Provider check unavailable');
  }
});

byId('copy-issue').addEventListener('click', async () => {
  const output = byId('issue-template');
  output.value = [supportCommand, 'Lucas local test', 'Test job: DEMO-001', 'Time and device:', 'Expected:', 'What happened:', 'Steps to repeat:']
    .filter(Boolean).join('\n');
  output.hidden = false;
  try {
    await navigator.clipboard.writeText(output.value);
    byId('copy-status').textContent = 'Issue template copied.';
  } catch {
    output.focus();
    output.select();
    byId('copy-status').textContent = 'Copy the selected issue template.';
  }
});

loadProject();
