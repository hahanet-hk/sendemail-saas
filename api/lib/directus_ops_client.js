/**
 * Directus client for saas_* projection sync and command processing.
 * Uses DIRECTUS_OPS_TOKEN only — never DIRECTUS_API_TOKEN / READ / PREVIEW.
 * Never expose this token to browsers or NEXT_PUBLIC_*.
 */

function trimEnv(name) {
  return String(process.env[name] || "").trim();
}

export function getDirectusOpsUrl() {
  return trimEnv("DIRECTUS_URL").replace(/\/$/, "");
}

export function getDirectusOpsToken() {
  return trimEnv("DIRECTUS_OPS_TOKEN");
}

export function isDirectusOpsSyncConfigured() {
  return Boolean(getDirectusOpsUrl() && getDirectusOpsToken());
}

export async function directusOpsRequest(method, path, { body, searchParams } = {}) {
  const base = getDirectusOpsUrl();
  const token = getDirectusOpsToken();
  if (!base || !token) {
    const err = new Error("DIRECTUS_OPS_NOT_CONFIGURED");
    err.code = "DIRECTUS_OPS_NOT_CONFIGURED";
    throw err;
  }
  const url = new URL(`${base}${path.startsWith("/") ? path : `/${path}`}`);
  if (searchParams) {
    for (const [k, v] of Object.entries(searchParams)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }
  }
  const res = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const msg = data?.errors?.[0]?.message || data?.message || res.statusText;
    const err = new Error(`Directus ops ${method} ${path} → ${res.status}: ${msg}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function upsertDirectusItem(collection, id, payload) {
  if (collection === "saas_ops_kpis") {
    try {
      await directusOpsRequest("PATCH", `/items/${collection}`, { body: payload });
      return "update";
    } catch (e) {
      if (e.status !== 403 && e.status !== 404) throw e;
    }
    await directusOpsRequest("POST", `/items/${collection}`, { body: { id, ...payload } });
    return "create";
  }
  try {
    await directusOpsRequest("PATCH", `/items/${collection}/${encodeURIComponent(id)}`, {
      body: payload,
    });
    return "update";
  } catch (e) {
    if (e.status !== 403 && e.status !== 404) throw e;
  }
  await directusOpsRequest("POST", `/items/${collection}`, {
    body: { id, ...payload },
  });
  return "create";
}
