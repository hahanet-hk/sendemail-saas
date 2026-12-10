/**
 * Tiny live probe helper (run inside a container with network).
 * Prints verdict only; redacts local-part.
 */
const emails = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['user@example.com', 'user@mailinator.com', 'user@spamgourmet.com', 'user@yahooo.com'];

const bases = [
  process.env.CHECKEMAIL_PROBE_URL,
  'http://checkemail-docker-web-1:3000/api/v1/verify',
  'http://127.0.0.1:3001/api/v1/verify',
  'https://checkemail.ai/api/v1/verify',
].filter(Boolean);

function redact(email) {
  const at = String(email).indexOf('@');
  return at > 0 ? `***@${email.slice(at + 1)}` : '[redacted]';
}

async function one(url, email) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Internal-Service': 'sendemail-worker' },
    body: JSON.stringify({ email }),
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text.slice(0, 200) };
  }
  return { status: res.status, data };
}

for (const url of [...new Set(bases)]) {
  console.log('BASE', url);
  for (const email of emails) {
    try {
      const { status, data } = await one(url, email);
      console.log(
        `${redact(email)} http=${status} verdict=${data?.verdict ?? 'n/a'} reason=${data?.reason ?? 'null'} stage=${data?.source_stage ?? 'null'} score=${data?.risk_score ?? 'null'}`,
      );
    } catch (err) {
      console.log(`${redact(email)} ERR ${err.message || err}`);
    }
  }
  console.log('---');
}
