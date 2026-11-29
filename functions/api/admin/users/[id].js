import { errorJson, isAdminEmail, json, readJson, requireAdmin } from '../../../../server/core.js';

export async function onRequestPatch({ request, env, params }) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const targetId = params && params.id ? String(params.id) : '';
  if (!targetId) return errorJson('缺少用户 ID', 400, 'MISSING_ID');

  const body = await readJson(request);
  if (!body || !['block', 'unblock'].includes(body.action)) {
    return errorJson('操作参数有误（仅支持 block / unblock）', 400, 'INVALID_ACTION');
  }

  const target = await env.DB.prepare('SELECT id, email, status FROM users WHERE id = ?')
    .bind(targetId)
    .first();
  if (!target) return errorJson('找不到该用户', 404, 'USER_NOT_FOUND');

  if (target.id === auth.user.id || isAdminEmail(target.email, env)) {
    return errorJson('不能拉黑管理员自己的账号', 400, 'CANNOT_MODIFY_ADMIN');
  }

  const now = new Date().toISOString();
  if (body.action === 'block') {
    await env.DB.prepare('UPDATE users SET status = ?, blocked_at = ? WHERE id = ?')
      .bind('blocked', now, target.id)
      .run();
    // 立即踢掉该用户的全部云端会话，阻止继续同步
    await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id).run();
    return json({ ok: true, id: target.id, status: 'blocked', blockedAt: now });
  }

  await env.DB.prepare('UPDATE users SET status = ?, blocked_at = NULL WHERE id = ?')
    .bind('active', target.id)
    .run();
  return json({ ok: true, id: target.id, status: 'active', blockedAt: null });
}

export async function onRequestDelete({ request, env, params }) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const targetId = params && params.id ? String(params.id) : '';
  if (!targetId) return errorJson('缺少用户 ID', 400, 'MISSING_ID');

  const target = await env.DB.prepare('SELECT id, email FROM users WHERE id = ?')
    .bind(targetId)
    .first();
  if (!target) return errorJson('找不到该用户', 404, 'USER_NOT_FOUND');

  if (target.id === auth.user.id || isAdminEmail(target.email, env)) {
    return errorJson('不能删除管理员自己的账号', 400, 'CANNOT_DELETE_ADMIN');
  }

  // 删除云端会话、云端账本、未用验证码与账号记录；不会影响任何人本地浏览器中已保存的账本
  await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id).run();
  await env.DB.prepare('DELETE FROM ledgers WHERE user_id = ?').bind(target.id).run();
  await env.DB.prepare('DELETE FROM otp_codes WHERE email = ?').bind(target.email).run();
  await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(target.id).run();

  return json({ ok: true, deletedId: target.id, email: target.email });
}
