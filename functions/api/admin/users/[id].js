import {
  errorJson,
  generateTempPassword,
  hashPassword,
  isAdminEmail,
  json,
  readJson,
  requireAdmin,
  validatePassword,
} from '../../../../server/core.js';

export async function onRequestPatch({ request, env, params }) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const targetId = params && params.id ? String(params.id) : '';
  if (!targetId) return errorJson('缺少用户 ID', 400, 'MISSING_ID');

  const body = await readJson(request);
  const allowed = ['block', 'unblock', 'reset-password', 'set-password'];
  if (!body || !allowed.includes(body.action)) {
    return errorJson('操作参数有误（支持 block / unblock / reset-password / set-password）', 400, 'INVALID_ACTION');
  }

  const target = await env.DB.prepare('SELECT id, email, status FROM users WHERE id = ?')
    .bind(targetId)
    .first();
  if (!target) return errorJson('找不到该用户', 404, 'USER_NOT_FOUND');

  // 重置密码允许对自己操作（管理员自己忘了密码），拉黑不行
  if (body.action !== 'reset-password' && body.action !== 'set-password') {
    if (target.id === auth.user.id || isAdminEmail(target.email, env)) {
      return errorJson('不能拉黑管理员自己的账号', 400, 'CANNOT_MODIFY_ADMIN');
    }
  }

  // 重置密码：没给密码就生成一个临时密码返回给管理员
  if (body.action === 'reset-password' || body.action === 'set-password') {
    const provided = typeof body.password === 'string' ? body.password : '';
    const temp = provided || generateTempPassword();
    const invalid = validatePassword(temp);
    if (invalid) return errorJson(invalid, 400, 'WEAK_PASSWORD');

    const now = new Date().toISOString();
    const hash = await hashPassword(temp);
    await env.DB.prepare(
      'UPDATE users SET password_hash = ?, password_updated_at = ? WHERE id = ?'
    )
      .bind(hash, now, target.id)
      .run();

    // 改了密码就把旧会话全部作废，避免旧设备继续在线
    await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id).run();

    return json({
      ok: true,
      id: target.id,
      email: target.email,
      action: 'reset-password',
      // 只在没有指定密码时回传临时密码，供管理员转告对方
      tempPassword: provided ? null : temp,
      passwordUpdatedAt: now,
      sessionsRevoked: true,
    });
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
