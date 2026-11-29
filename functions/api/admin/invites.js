import {
  errorJson,
  generateInviteCode,
  json,
  readJson,
  requireAdmin,
} from '../../../server/core.js';

export async function onRequestGet({ request, env }) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const { results } = await env.DB.prepare(
    `SELECT code, status, note, created_by, created_at, used_by_email, used_at, expires_at
     FROM invite_codes
     ORDER BY created_at DESC
     LIMIT 200`
  ).all();

  const invites = (results || []).map(row => ({
    code: row.code,
    status: row.status,
    note: row.note || '',
    createdBy: row.created_by,
    createdAt: row.created_at,
    usedByEmail: row.used_by_email || null,
    usedAt: row.used_at || null,
    expiresAt: row.expires_at || null,
  }));

  return json({ ok: true, invites });
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const body = await readJson(request);
  if (body === null) return errorJson('请求格式有误', 400, 'INVALID_JSON');

  const note = String(body.note || '').trim().slice(0, 60);
  const now = new Date().toISOString();

  let code = '';
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = generateInviteCode();
    const exists = await env.DB.prepare('SELECT code FROM invite_codes WHERE code = ?')
      .bind(candidate)
      .first();
    if (!exists) {
      code = candidate;
      break;
    }
  }
  if (!code) return errorJson('生成邀请码失败，请重试', 500, 'INVITE_GEN_FAILED');

  await env.DB.prepare(
    `INSERT INTO invite_codes (code, status, note, created_by, created_at)
     VALUES (?, 'unused', ?, ?, ?)`
  )
    .bind(code, note, auth.user.email, now)
    .run();

  return json(
    {
      ok: true,
      invite: {
        code,
        status: 'unused',
        note,
        createdBy: auth.user.email,
        createdAt: now,
        usedByEmail: null,
        usedAt: null,
        expiresAt: null,
      },
    },
    201
  );
}
