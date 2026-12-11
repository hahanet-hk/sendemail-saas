import crypto from 'node:crypto';
import { shouldRecordTrackingEvent } from './domains/reputation/index.js';

const GIF_1X1 = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

/** Prefer TRACKING_LINK_SECRET; fall back to WEBHOOK_SIGNING_SECRET. Empty = refuse signed redirects. */
export function getTrackingSecret() {
  return String(process.env.TRACKING_LINK_SECRET || process.env.WEBHOOK_SIGNING_SECRET || '');
}

/** HMAC-SHA256 hex over `${trackingUid}|${url}`. Returns null when secret missing. */
export function signTrackingUrl(trackingUid, url, secret = getTrackingSecret()) {
  if (!secret || !trackingUid || url == null) return null;
  return crypto.createHmac('sha256', secret).update(`${trackingUid}|${url}`).digest('hex');
}

/** Constant-time verify of click-redirect signature. */
export function verifyTrackingSignature(trackingUid, url, sig, secret = getTrackingSecret()) {
  if (!secret || !sig || !trackingUid || url == null) return false;
  const expected = signTrackingUrl(trackingUid, url, secret);
  if (!expected) return false;
  const a = Buffer.from(String(sig));
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function injectTrackingHtml(html, trackingUid, baseUrl = 'https://app.sendemail.ai') {
  if (!html || !trackingUid) return html;
  const secret = getTrackingSecret();
  const linked = html.replace(/href="(https?:\/\/[^"]+)"/gi, (_, u) => {
    const s = signTrackingUrl(trackingUid, u, secret);
    if (!s) {
      // No secret configured: leave original href (do not emit unsigned open redirects).
      return `href="${u}"`;
    }
    return `href="${baseUrl}/t/c/${trackingUid}?u=${encodeURIComponent(u)}&s=${s}"`;
  });
  const pixel = `<img src="${baseUrl}/t/o/${trackingUid}.gif" width="1" height="1" alt="" style="display:none" />`;
  return linked.includes('</body>') ? linked.replace('</body>', `${pixel}</body>`) : `${linked}${pixel}`;
}

export function registerTrackingRoutes(app, pool) {
  app.get('/t/o/:uid.gif', async (req, res) => {
    const uid = String(req.params.uid || '').slice(0, 64);
    const ip = String(req.ip || '').slice(0, 45);
    // Dedup open pixel storms (same uid+IP within TRACKING_DEDUP_WINDOW_MS; process-local).
    if (shouldRecordTrackingEvent('open', uid, ip)) {
      const [d] = await pool.query('SELECT tenant_id, dispatch_uid FROM sendemail_saas.email_dispatches WHERE dispatch_uid=? LIMIT 1', [uid]).catch(() => [[]]);
      if (d.length) {
        await pool.query('INSERT INTO sendemail_saas.email_events (tenant_id, dispatch_uid, tracking_uid, event_type, ip_address, user_agent) VALUES (?, ?, ?, "open", ?, ?)', [d[0].tenant_id, d[0].dispatch_uid, uid, ip, String(req.headers['user-agent'] || '').slice(0, 250)]).catch(() => {});
      }
    }
    res.setHeader('Content-Type', 'image/gif');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.send(GIF_1X1);
  });

  app.get('/t/c/:uid', async (req, res) => {
    const uid = String(req.params.uid || '').slice(0, 64);
    const target = String(req.query.u || '');
    const sig = String(req.query.s || '');
    if (!target || !/^https?:\/\//i.test(target)) return res.status(400).send('Invalid URL');
    if (!verifyTrackingSignature(uid, target, sig)) return res.status(400).send('Invalid signature');
    const ip = String(req.ip || '').slice(0, 45);
    if (shouldRecordTrackingEvent('click', uid, ip)) {
      const [d] = await pool.query('SELECT tenant_id, dispatch_uid FROM sendemail_saas.email_dispatches WHERE dispatch_uid=? LIMIT 1', [uid]).catch(() => [[]]);
      if (d.length) {
        await pool.query('INSERT INTO sendemail_saas.email_events (tenant_id, dispatch_uid, tracking_uid, event_type, target_url, ip_address, user_agent) VALUES (?, ?, ?, "click", ?, ?, ?)', [d[0].tenant_id, d[0].dispatch_uid, uid, target, ip, String(req.headers['user-agent'] || '').slice(0, 250)]).catch(() => {});
      }
    }
    res.redirect(302, target);
  });
}
