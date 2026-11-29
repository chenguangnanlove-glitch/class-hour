import { errorJson, json, readJson, requireUser } from '../../server/core.js';

export async function onRequestGet({ request, env }) {
  const auth = await requireUser(request, env);
  if (auth.error) return auth.error;

  const row = await env.DB.prepare('SELECT payload, updated_at FROM ledgers WHERE user_id = ?')
    .bind(auth.user.id)
    .first();

  if (!row) {
    return json({ ok: true, ledger: null, updatedAt: null });
  }

  try {
    return json({
      ok: true,
      ledger: JSON.parse(row.payload),
      updatedAt: row.updated_at,
    });
  } catch {
    return errorJson('云端账本数据损坏，请联系管理员', 500, 'CORRUPT_LEDGER');
  }
}

export async function onRequestPut({ request, env }) {
  const auth = await requireUser(request, env);
  if (auth.error) return auth.error;

  const body = await readJson(request);
  if (!body || !body.ledger || typeof body.ledger !== 'object') {
    return errorJson('缺少账本数据', 400, 'INVALID_LEDGER');
  }

  const payload = JSON.stringify(body.ledger);
  if (payload.length > 5 * 1024 * 1024) {
    return errorJson('账本数据过大（上限 5MB）', 413, 'PAYLOAD_TOO_LARGE');
  }

  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO ledgers (user_id, payload, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`
  )
    .bind(auth.user.id, payload, now)
    .run();

  await env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?')
    .bind(now, auth.session.id)
    .run();

  return json({ ok: true, updatedAt: now });
}
