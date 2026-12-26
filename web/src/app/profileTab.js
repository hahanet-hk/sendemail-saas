'use client';
import { useState } from 'react';
export default function ProfileTab({ user, tenant, onRefresh }) {
  const [fullName, setFullName] = useState(user?.full_name || '');
  const [cur, setCur] = useState(''); const [nw, setNw] = useState(''); const [cf, setCf] = useState('');
  const [msg, setMsg] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  async function save(e) {
    e.preventDefault(); setMsg(''); setErr('');
    if (nw && nw !== cf) return setErr('Passwords do not match');
    setBusy(true);
    const r = await fetch('/api/v1/auth/profile', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ full_name: fullName, current_password: cur, new_password: nw }) });
    const d = await r.json(); setBusy(false);
    if (!r.ok) return setErr(d.error || 'Failed');
    setMsg('Saved successfully'); setCur(''); setNw(''); setCf(''); if (onRefresh) onRefresh();
  }
  return (
    <div className="se-profile-card">
      <h3>Profile &amp; Password ({user?.email})</h3>
      <form onSubmit={save}>
        <label className="se-profile-label" htmlFor="se-profile-name">Full Name</label>
        <input id="se-profile-name" className="se-profile-input" placeholder="Full Name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
        <label className="se-profile-label" htmlFor="se-profile-current">
          Current Password <span className="se-profile-hint">(required to change password)</span>
        </label>
        <input id="se-profile-current" className="se-profile-input" type="password" placeholder="Current Password" value={cur} onChange={(e) => setCur(e.target.value)} />
        <label className="se-profile-label" htmlFor="se-profile-new">New Password <span className="se-profile-hint">(min 8 chars)</span></label>
        <input id="se-profile-new" className="se-profile-input" type="password" placeholder="New Password" value={nw} onChange={(e) => setNw(e.target.value)} />
        <label className="se-profile-label" htmlFor="se-profile-confirm">Confirm New Password</label>
        <input id="se-profile-confirm" className="se-profile-input" type="password" placeholder="Confirm New Password" value={cf} onChange={(e) => setCf(e.target.value)} />
        {err && <div className="se-profile-err">{err}</div>}
        {msg && <div className="se-profile-ok">{msg}</div>}
        <button disabled={busy} className="se-profile-save">{busy ? 'Saving...' : 'Save Changes'}</button>
      </form>
    </div>
  );
}
