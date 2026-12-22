/**
 * Preserve client_id + return_to across account form GET and error re-renders.
 * Both query (action URL) and body (hidden fields) must carry them so
 * resolveReturnTo still works after a failed POST.
 */

/**
 * @param {string} path e.g. /oauth/account/password
 * @param {{ clientId?: string, returnTo?: string }} opts
 */
export function buildAccountAction(path, { clientId = '', returnTo = '' } = {}) {
  const q = new URLSearchParams();
  const cid = String(clientId || '').trim();
  const rt = String(returnTo || '').trim();
  if (cid) q.set('client_id', cid);
  if (rt) q.set('return_to', rt);
  const qs = q.toString();
  return qs ? `${path}?${qs}` : path;
}

/**
 * Hidden inputs so a bare action still posts client_id / return_to.
 * @param {{ clientId?: string, returnTo?: string }} opts
 */
export function accountFormHiddenFieldsHtml(escapeHtml, { clientId = '', returnTo = '' } = {}) {
  const cid = String(clientId || '').trim();
  const rt = String(returnTo || '').trim();
  let html = '';
  if (cid) html += `<input type="hidden" name="client_id" value="${escapeHtml(cid)}">`;
  if (rt) html += `<input type="hidden" name="return_to" value="${escapeHtml(rt)}">`;
  return html;
}

/**
 * @param {{ query?: object, body?: object }} reqLike
 */
export function readAccountFormParams(reqLike) {
  const q = reqLike?.query || {};
  const b = reqLike?.body || {};
  return {
    clientId: String(q.client_id || b.client_id || '').trim(),
    returnToRaw: String(q.return_to || b.return_to || '').trim(),
  };
}
