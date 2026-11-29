import { errorJson, json, normalizeInviteCode, requireAdmin } from '../../../../server/core.js';

export async function onRequestDelete({ request, env, params }) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const code = normalizeInviteCode(params && params.code ? String(params.code) : '');
  if (!code) return errorJson('缺少邀请码', 400, 'MISSING_CODE');

  const row = await env.DB.prepare('SELECT code, status FROM invite_codes WHERE code = ?')
    .bind(code)
    .first();
  if (!row) return errorJson('找不到该邀请码', 404, 'INVITE_NOT_FOUND');
  if (row.status !== 'unused') {
    return errorJson('只能作废尚未使用的邀请码', 400, 'INVITE_NOT_UNUSED');
  }

  await env.DB.prepare("UPDATE invite_codes SET status = 'revoked' WHERE code = ?")
    .bind(code)
    .run();

  return json({ ok: true, code, status: 'revoked' });
}
