import {
  hashPassword,
  verifyPassword,
  sha256,
  generateApiKey,
  parseCookies,
  clearSessionCookie,
  setSessionCookie,
} from './auth.js';
import {
  ensureTenant,
  registerAccount,
  createSession,
} from './domains/auth/index.js';

export { ensureTenant };

export function registerAuthRoutes(app, pool, authMw) {
  app.post('/api/v1/auth/register', async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const pw = String(req.body?.password || '');
    const fn = String(req.body?.full_name || '').trim();
    if (!email.includes('@') || pw.length < 8) {
      return res.status(400).json({ error: 'INVALID_EMAIL_OR_SHORT_PASSWORD' });
    }
    const [ex] = await pool.query('SELECT id FROM global_auth.users WHERE email = ? LIMIT 1', [email]);
    if (ex.length) return res.status(409).json({ error: 'EMAIL_ALREADY_REGISTERED' });
    try {
      const { user, tenant, sessionToken } = await registerAccount(
        pool,
        { email, password: pw, fullName: fn },
        req
      );
      setSessionCookie(res, sessionToken);
      res.status(201).json({
        user,
        tenant: {
          id: tenant.id,
          name: tenant.name,
          credit_balance: tenant.credit_balance,
          monthly_quota: tenant.monthly_quota,
          used_quota: tenant.used_quota,
        },
      });
    } catch (e) {
      if (e?.errno === 1062 || Number(e?.code) === 1062) {
        return res.status(409).json({ error: 'EMAIL_ALREADY_REGISTERED' });
      }
      throw e;
    }
  });

  app.post('/api/v1/auth/login', async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const pw = String(req.body?.password || '');
    const [rows] = await pool.query(
      'SELECT id, uuid, email, password_hash, full_name, status FROM global_auth.users WHERE email = ? LIMIT 1',
      [email]
    );
    if (!rows.length || !verifyPassword(pw, rows[0].password_hash)) {
      return res.status(401).json({ error: 'INVALID_CREDENTIALS' });
    }
    if (rows[0].status !== 'active') return res.status(403).json({ error: 'ACCOUNT_SUSPENDED' });
    const user = {
      id: rows[0].id,
      uuid: rows[0].uuid,
      email: rows[0].email,
      full_name: rows[0].full_name,
    };
    const t = await ensureTenant(pool, user);
    await createSession(pool, user.id, req, res);
    res.json({
      user,
      tenant: {
        id: t.id,
        name: t.name,
        credit_balance: t.credit_balance,
        monthly_quota: t.monthly_quota,
        used_quota: t.used_quota,
      },
    });
  });

  app.post('/api/v1/auth/logout', async (req, res) => {
    const c = parseCookies(req);
    if (c.se_session) {
      await pool.query('DELETE FROM global_auth.sessions WHERE token_hash = ?', [sha256(c.se_session)]).catch(() => {});
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.get('/api/v1/auth/session', authMw, async (req, res) => {
    const [[ds]] = await pool.query(
      'SELECT COALESCE(SUM(recipient_count),0) total_recipients, COALESCE(SUM(CASE WHEN status="sent" THEN recipient_count ELSE 0 END),0) sent_recipients, COUNT(*) total_dispatches FROM sendemail_saas.email_dispatches WHERE tenant_id=?',
      [req.tenant.id]
    );
    let vs = { total_checked: 0, blocked_invalid: 0, deliverable_count: 0 };
    try {
      const [[r]] = await pool.query(
        'SELECT COALESCE(SUM(total_count),0) total_checked, COALESCE(SUM(blocked_count),0) blocked_invalid, COALESCE(SUM(safe_count),0) deliverable_count FROM sendemail_saas.verification_batches WHERE tenant_id=?',
        [req.tenant.id]
      );
      if (r) vs = r;
    } catch {
      try {
        const [[r]] = await pool.query(
          'SELECT COALESCE(SUM(total_count),0) total_checked, COALESCE(SUM(undeliverable_count),0) blocked_invalid FROM sendemail_saas.verification_batches WHERE tenant_id=?',
          [req.tenant.id]
        );
        if (r) vs = r;
      } catch {
        try {
          const [[r2]] = await pool.query(
            'SELECT COALESCE(SUM(total_count),0) total_checked, 0 blocked_invalid FROM sendemail_saas.verification_batches WHERE tenant_id=?',
            [req.tenant.id]
          );
          if (r2) vs = r2;
        } catch {}
      }
    }
    const totalChecked = Number(vs.total_checked);
    const blockedInvalid = Number(vs.blocked_invalid);
    const total_checked = Number.isFinite(totalChecked) ? totalChecked : 0;
    const blocked_invalid = Number.isFinite(blockedInvalid) ? blockedInvalid : 0;
    const rawDeliverable = vs.deliverable_count;
    const parsedDeliverable = Number(rawDeliverable);
    const deliverable_count = rawDeliverable === undefined || rawDeliverable === null || rawDeliverable === '' || !Number.isFinite(parsedDeliverable)
      ? Math.max(0, total_checked - blocked_invalid)
      : parsedDeliverable;
    const totalRecipients = Number(ds?.total_recipients);
    const sentRecipients = Number(ds?.sent_recipients);
    const totalDispatches = Number(ds?.total_dispatches);
    const stats = {
      total_recipients: Number.isFinite(totalRecipients) ? totalRecipients : 0,
      sent_recipients: Number.isFinite(sentRecipients) ? sentRecipients : 0,
      total_dispatches: Number.isFinite(totalDispatches) ? totalDispatches : 0,
      total_sent: Number.isFinite(sentRecipients) ? sentRecipients : 0,
    };
    const [recent] = await pool.query(
      'SELECT dispatch_uid, mode, subject, recipient_count, status, created_at FROM sendemail_saas.email_dispatches WHERE tenant_id=? ORDER BY id DESC LIMIT 8',
      [req.tenant.id]
    );
    res.json({
      user: req.user || { email: req.tenant.email, full_name: req.tenant.name },
      tenant: req.tenant,
      stats,
      verify_stats: { total_checked, blocked_invalid, deliverable_count },
      recent_dispatches: recent,
    });
  });

  app.get('/api/v1/api-keys', authMw, async (req, res) => {
    const [keys] = await pool.query(
      'SELECT id, name, key_prefix, environment, scopes, last_used_at, last_used_ip, revoked_at, created_at FROM sendemail_saas.api_keys WHERE tenant_id=? ORDER BY id DESC',
      [req.tenant.id]
    );
    res.json({
      keys: keys.map((k) => ({
        ...k,
        scopes: typeof k.scopes === 'string' ? JSON.parse(k.scopes) : k.scopes,
      })),
    });
  });

  app.post('/api/v1/api-keys', authMw, async (req, res) => {
    const name = String(req.body?.name || '').trim();
    const env = req.body?.environment === 'test' ? 'test' : 'live';
    const allowed = ['send:transactional', 'send:campaign', 'verify:read'];
    const scopes = Array.isArray(req.body?.scopes)
      ? req.body.scopes.filter((s) => allowed.includes(s))
      : allowed;
    if (!name || !scopes.length) return res.status(400).json({ error: 'NAME_AND_SCOPES_REQUIRED' });
    const g = generateApiKey(env);
    const [ins] = await pool.query(
      'INSERT INTO sendemail_saas.api_keys (tenant_id, name, key_prefix, key_hash, environment, scopes) VALUES (?, ?, ?, ?, ?, ?)',
      [req.tenant.id, name, g.prefix, g.hash, env, JSON.stringify(scopes)]
    );
    res.status(201).json({
      id: ins.insertId,
      name,
      key_prefix: g.prefix,
      secret_key: g.raw,
      environment: env,
      scopes,
      created_at: new Date().toISOString(),
    });
  });

  app.delete('/api/v1/api-keys/:id', authMw, async (req, res) => {
    const [u] = await pool.query(
      'UPDATE sendemail_saas.api_keys SET revoked_at=NOW() WHERE id=? AND tenant_id=? AND revoked_at IS NULL',
      [Number(req.params.id), req.tenant.id]
    );
    if (!u.affectedRows) return res.status(404).json({ error: 'KEY_NOT_FOUND' });
    res.json({ ok: true });
  });

  app.put('/api/v1/auth/profile', authMw, async (req, res) => {
    if (!req.user?.id) return res.status(401).json({ error: 'USER_SESSION_REQUIRED' });
    const fn = req.body?.full_name !== undefined ? String(req.body.full_name || '').trim() : undefined;
    const cur = String(req.body?.current_password || '');
    const nw = String(req.body?.new_password || '');
    if (fn !== undefined) {
      await pool.query('UPDATE global_auth.users SET full_name=? WHERE id=?', [fn || null, req.user.id]);
    }
    if (nw) {
      if (nw.length < 8) return res.status(400).json({ error: 'PASSWORD_TOO_SHORT_MIN_8' });
      const [[u]] = await pool.query('SELECT password_hash FROM global_auth.users WHERE id=?', [req.user.id]);
      if (u?.password_hash && !verifyPassword(cur, u.password_hash)) {
        return res.status(401).json({ error: 'INVALID_CURRENT_PASSWORD' });
      }
      await pool.query('UPDATE global_auth.users SET password_hash=? WHERE id=?', [hashPassword(nw), req.user.id]);
    }
    const [[up]] = await pool.query(
      'SELECT id, uuid, email, full_name, status FROM global_auth.users WHERE id=?',
      [req.user.id]
    );
    res.json({ ok: true, user: up });
  });
}
