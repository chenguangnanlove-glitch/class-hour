/* 简课时 · 用户自助修改密码
 *
 * POST /api/auth/change-password
 * body: { currentPassword?, newPassword }
 *
 * 区分两类账号：
 *   A. 已设过密码（password_hash 不为 NULL）→ 必须校验 currentPassword
 *      否则任何拿到已登录设备的人都能直接改走密码，属于提权
 *   B. 从未设过密码（password_hash 为 NULL，早期只用验证码注册的账号）
 *      → 允许不传 currentPassword，直接设置初始密码
 *      有效会话本身就是身份证明；不再要求验证码，因为发信通道有限制
 *
 * 会话清理：保留当前设备，踢掉其他所有设备。
 * 对比：管理员重置密码（admin/users/[id].js）是全部踢掉——那是管理员在操作，
 * 被重置的人本来就该重新登录。两处策略不同，是有意的。
 */

import {
  errorJson,
  hashPassword,
  json,
  readJson,
  requireUser,
  validatePassword,
  verifyPassword,
} from '../../../server/core.js';

export async function onRequestPost({ request, env }) {
  const auth = await requireUser(request, env);
  if (auth.error) return auth.error;

  const body = await readJson(request);
  if (!body) return errorJson('请求格式有误', 400, 'INVALID_JSON');

  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
  const invalid = validatePassword(newPassword);
  if (invalid) return errorJson(invalid, 400, 'WEAK_PASSWORD');

  const row = await env.DB.prepare(
    'SELECT id, email, status, password_hash FROM users WHERE id = ?'
  )
    .bind(auth.user.id)
    .first();

  if (!row) {
    return errorJson('账号不存在或已被删除', 404, 'USER_NOT_FOUND');
  }

  const hasPassword = Boolean(row.password_hash);

  // 情况 A：已设过密码，必须校验旧密码
  if (hasPassword) {
    const currentPassword =
      typeof body.currentPassword === 'string' ? body.currentPassword : '';
    if (!currentPassword) {
      return errorJson('请输入当前密码', 400, 'CURRENT_PASSWORD_REQUIRED');
    }
    const ok = await verifyPassword(currentPassword, row.password_hash);
    if (!ok) {
      return errorJson('当前密码不正确', 401, 'INVALID_CREDENTIALS');
    }
  }

  const now = new Date().toISOString();
  const hash = await hashPassword(newPassword);

  await env.DB.prepare(
    'UPDATE users SET password_hash = ?, password_updated_at = ? WHERE id = ?'
  )
    .bind(hash, now, row.id)
    .run();

  // 保留当前设备的会话，踢掉其他所有设备
  const revoked = await env.DB.prepare(
    'DELETE FROM sessions WHERE user_id = ? AND id != ?'
  )
    .bind(row.id, auth.session.id)
    .run();

  return json({
    ok: true,
    action: hasPassword ? 'changed' : 'created',
    hasPassword: true,
    passwordUpdatedAt: now,
    otherSessionsRevoked: revoked.meta ? revoked.meta.changes : 0,
    message: hasPassword ? '密码已修改' : '密码已设置',
  });
}
