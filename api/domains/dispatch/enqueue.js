import crypto from "node:crypto";

/**
 * Build BullMQ job data for email-dispatch.
 * Never includes mwApiKey / credentials — worker loads secrets by tenantId.
 */
export function buildDispatchJobPayload({
  dispatchUid,
  tenantId,
  channelId = null,
  mode,
  subject,
  html = "",
  text = "",
  fromName,
  fromEmail,
  recipients,
  skipVerification = false
}) {
  return {
    dispatchUid,
    tenantId,
    channelId: channelId || null,
    mode,
    subject,
    html: html || "",
    text: text || "",
    fromName,
    fromEmail,
    recipients: Array.isArray(recipients) ? recipients : [],
    skipVerification: Boolean(skipVerification)
  };
}

const DEFAULT_JOB_OPTS = {
  attempts: 3,
  backoff: { type: "exponential", delay: 2000 },
  removeOnComplete: 1000,
  removeOnFail: 2000
};

export async function insertDispatchRow(pool, {
  tenantId,
  mode,
  subject,
  recipientCount,
  dispatchUid = null
}) {
  const uid = dispatchUid || crypto.randomUUID();
  await pool.query(
    'INSERT INTO email_dispatches (tenant_id,dispatch_uid,mode,subject,recipient_count,status) VALUES (?,?,?,?,?,"queued")',
    [tenantId, uid, mode, subject, recipientCount]
  );
  return uid;
}

export async function markDispatchFailed(pool, tenantId, dispatchUid, message) {
  await pool
    .query(
      'UPDATE email_dispatches SET status="failed", error_message=? WHERE dispatch_uid=? AND tenant_id=?',
      [String(message || "FAILED").slice(0, 500), dispatchUid, tenantId]
    )
    .catch(() => {});
}

export async function enqueueDispatchJob(dispatchQueue, jobData, opts = DEFAULT_JOB_OPTS) {
  if (!dispatchQueue) return null;
  return dispatchQueue.add("dispatch-email", jobData, opts);
}

/**
 * Insert email_dispatches row and enqueue BullMQ job (no secrets in payload).
 * On queue failure marks the row failed then rethrows so caller can refund.
 */
export async function insertAndEnqueueDispatch(pool, dispatchQueue, {
  tenantId,
  mode,
  subject,
  recipientCount,
  channelId = null,
  html = "",
  text = "",
  fromName,
  fromEmail,
  recipients,
  skipVerification = false,
  dispatchUid = null
}) {
  const uid = await insertDispatchRow(pool, {
    tenantId,
    mode,
    subject,
    recipientCount,
    dispatchUid
  });

  const jobData = buildDispatchJobPayload({
    dispatchUid: uid,
    tenantId,
    channelId,
    mode,
    subject,
    html,
    text,
    fromName,
    fromEmail,
    recipients,
    skipVerification
  });

  try {
    await enqueueDispatchJob(dispatchQueue, jobData);
  } catch (err) {
    await markDispatchFailed(pool, tenantId, uid, err?.message || "QUEUE_ADD_FAILED");
    throw err;
  }

  return { dispatchUid: uid, jobData };
}
