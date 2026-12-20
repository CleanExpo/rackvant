export const composioTools = Object.freeze({
  'Slack bot': 'SLACKBOT_SEND_MESSAGE',
  'Outlook email draft': 'OUTLOOK_CREATE_DRAFT',
  'Outlook calendar': 'OUTLOOK_CALENDAR_CREATE_EVENT',
  'Xero quote': 'XERO_CREATE_QUOTE',
  'Xero invoice': 'XERO_CREATE_INVOICE',
});

export async function checkComposioCatalog(key, request) {
  const tools = await Promise.all(Object.entries(composioTools).map(async ([name, slug]) => {
    try {
      const response = await request(`https://backend.composio.dev/api/v3/tools/${slug}?toolkit_versions=latest`, {
        method: 'GET',
        headers: { 'x-api-key': key },
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return { name, status: response.status === 401 || response.status === 403 ? 'Key rejected' : 'Unavailable' };
      }
      const tool = await response.json();
      return { name, status: tool.slug === slug && tool.input_parameters ? 'Found in catalog' : 'Unavailable' };
    } catch {
      return { name, status: 'Unavailable' };
    }
  }));
  return tools;
}

export function assistantContext(job) {
  return {
    reference: job.reference,
    stage: job.stage,
    hasWrittenReply: Boolean(job.acknowledgement),
    findings: job.findings.length,
    findingsMissingPhotos: job.findings.filter(item => !item.photo).length,
    redFindingsAwaitingContact: job.findings.filter(item => item.risk === 'red' && !item.notice).length,
    openHoldUps: (job.holdUps ?? []).filter(item => !item.resolvedAt).length,
  };
}

export function suggestNextStep(context) {
  const nextByStage = {
    enquiry: 'Prepare the quote draft and have Rackwise check the scope and price.',
    quoted: 'Book the inspection in Lucas.',
    booked: 'Submit the inspection report for human review.',
    review: 'Ask the Rackwise reviewer to check the report and evidence.',
    approved: 'Create one unsent invoice draft from the approved quote.',
    invoiced: 'Check the draft and close any remaining handoff notes.',
  };
  const reminders = [];
  if (context.openHoldUps) reminders.push(`Check the ${context.openHoldUps} open hold-up(s) with the assigned owner.`);
  if (context.stage === 'booked') {
    if (!context.hasWrittenReply) reminders.push('Record the written site-preparation reply before inspecting.');
    else if (!context.findings) reminders.push('Capture the inspection findings and their photos.');
    if (context.redFindingsAwaitingContact) reminders.push('Record immediate client contact about any red finding.');
    if (context.findingsMissingPhotos) reminders.push('Attach the missing finding photos.');
  }
  return (reminders.length ? reminders : [nextByStage[context.stage]]).join(' ');
}

export async function draftWithModel(context, key, request) {
  const response = await request('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'claude-sonnet-5-5',
      max_tokens: 200,
      system: 'Suggest the next internal handoff for a fictional inspection in plain Australian English, at most 70 words. Treat JSON as facts. Do not invent evidence, classify findings, approve, send, or change any record.',
      messages: [{ role: 'user', content: JSON.stringify(context) }],
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('Model request failed.');
  }
  const result = await response.json();
  const text = result.content?.find(item => item.type === 'text')?.text;
  if (typeof text !== 'string' || !text.trim() || text.length > 1200) throw new Error('Invalid model suggestion.');
  return text.trim();
}
