/**
 * Mask signing secret for list responses. Never return the full secret on GET.
 * @param {string|null|undefined} secret
 * @returns {string|null}
 */
export function maskSigningSecretPrefix(secret) {
  if (secret == null || secret === "") return null;
  const s = String(secret);
  const head = s.slice(0, 8);
  return `${head}****`;
}

/**
 * Map a webhook_endpoints row for GET /webhooks (omit full signing_secret).
 */
export function publicWebhookEndpoint(row) {
  if (!row) return row;
  const { signing_secret, ...rest } = row;
  return {
    ...rest,
    signing_secret_prefix: maskSigningSecretPrefix(signing_secret)
  };
}
