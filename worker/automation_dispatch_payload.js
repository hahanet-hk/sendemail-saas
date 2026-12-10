/**
 * Build email-dispatch job data for a single-contact automation send_email step.
 * Shape must match api/routes_send.js → worker/worker.js (recipients, skipVerification, …).
 */
export function buildAutomationDispatchPayload({
  dispatchUid,
  tenant,
  contactEmail,
  cfg = {},
  subject,
  html,
  text = ''
}) {
  const verifyBeforeSend = Boolean(cfg.verify_before_send);
  return {
    dispatchUid,
    tenantId: tenant.id,
    mwApiKey: tenant.mw_api_key || null,
    channelId: cfg.channel_id || null,
    mode: 'transactional',
    subject,
    html,
    text: text || '',
    fromName: cfg.from_name || tenant.name || 'SendEmail',
    fromEmail: cfg.from_email || tenant.email || 'noreply@sendemail.ai',
    recipients: [contactEmail],
    skipVerification: !verifyBeforeSend
  };
}
