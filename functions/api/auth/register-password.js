/* 简课时 · 密码注册
 *
 * POST /api/auth/register-password
 * body: { email, password, inviteCode }
 *
 * 准入规则与验证码注册保持一致：公开注册模式可直接注册，
 * 「仅邀请码可注册」模式必须携带有效邀请码。管理员邮箱永远放行。
 * 注册成功后直接签发会话，无需再去收邮件。
 */

import {
  buildUserPayload,
  errorJson,
  generateId,
  getRegistrationMode,
  hashPassword,
  isAdminEmail,
  isValidEmail,
  issueSession,
  json,
  normalizeEmail,
  normalizeInviteCode,
  readJson,
  validatePassword,
} from '../../../server/core.js';

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) {
    return errorJson('云端数据库尚未配置（缺少 DB 绑定）', 503, 'DB_NOT_CONFIGURED');
  }

  const body = await readJson(request);
  if (!body) return errorJson('请求格式有误', 400, 'INVALID_JSON');

  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) {
    return errorJson('请输入正确的邮箱地址', 400, 'INVALID_EMAIL');
  }

  const passwordError = validatePassword(body.password);
  if (passwordError) {
    return errorJson(passwordError, 400, 'WEAK_PASSWORD');
  }

  const inviteCode = normalizeInviteCode(body.inviteCode || '');
  const nowDate = new Date();
  const now = nowDate.toISOString();

  const existing = await env.DB.prepare(
    'SELECT id, email, status FROM users WHERE email = ?'
  )
    .bind(email)
    .first();

  if (existing) {
    if (existing.status === 'blocked') {
      return errorJson('该账号已被管理员拉黑，无法使用', 403, 'ACCOUNT_BLOCKED');
    }
    // 已注册过的账号不允许用这个接口覆盖密码，避免别人拿邮箱就能改密码
    return errorJson(
      '该邮箱已注册，请直接用密码登录；忘记密码请联系管理员重置',
      409,
      'ALREADY_REGISTERED'
    );
  }

  const registrationMode = await getRegistrationMode(env);
  const isAdmin = isAdminEmail(email, env);
  let claimedCode = null;

  if (registrationMode === 'invite_only' && !isAdmin) {
    if (!inviteCode) {
      return errorJson(
        '当前已关闭公开注册，需要输入有效邀请码才能注册',
        403,
        'INVITE_REQUIRED',
        { registrationMode }
      );
    }

    // 原子抢占，避免同一邀请码被并发使用
    const claim = await env.DB.prepare(
      `UPDATE invite_codes
       SET status = 'used', used_by_email = ?, used_at = ?
       WHERE code = ? AND status = 'unused' AND (expires_at IS NULL OR expires_at > ?)`
    )
      .bind(email, now, inviteCode, now)
      .run();

    if (!claim.meta || claim.meta.changes !== 1) {
      return errorJson('邀请码无效、已被使用或已作废，请联系管理员获取新邀请码', 400, 'INVALID_INVITE');
    }
    claimedCode = inviteCode;
  } else if (inviteCode) {
    // 公开注册模式下附带邀请码也记录来源，便于溯源
    const claim = await env.DB.prepare(
      `UPDATE invite_codes
       SET status = 'used', used_by_email = ?, used_at = ?
       WHERE code = ? AND status = 'unused' AND (expires_at IS NULL OR expires_at > ?)`
    )
      .bind(email, now, inviteCode, now)
      .run();
    if (claim.meta && claim.meta.changes === 1) claimedCode = inviteCode;
  }

  const passwordHash = await hashPassword(body.password);
  const userId = generateId('usr');

  try {
    await env.DB.prepare(
      `INSERT INTO users (id, email, status, invited_by_code, created_at, last_login_at, password_hash, password_updated_at)
       VALUES (?, ?, 'active', ?, ?, ?, ?, ?)`
    )
      .bind(userId, email, claimedCode, now, now, passwordHash, now)
      .run();
  } catch (err) {
    // 并发注册时唯一索引会冲突，把邀请码退回可用状态
    if (claimedCode) {
      await env.DB.prepare(
        `UPDATE invite_codes SET status = 'unused', used_by_email = NULL, used_at = NULL
         WHERE code = ? AND used_by_email = ?`
      )
        .bind(claimedCode, email)
        .run();
    }
    const message = String(err && err.message ? err.message : err);
    if (/UNIQUE/i.test(message)) {
      return errorJson('该邮箱刚刚已被注册，请直接登录', 409, 'ALREADY_REGISTERED');
    }
    return errorJson('注册失败，请稍后重试', 500, 'REGISTER_FAILED');
  }

  const session = await issueSession(request, env, userId);
  const user = await buildUserPayload(env, {
    id: userId,
    email,
    status: 'active',
    invited_by_code: claimedCode,
    created_at: now,
    last_login_at: now,
    password_hash: passwordHash,
  });

  return json(
    {
      ok: true,
      isNewUser: true,
      registrationMode,
      user,
      message: '注册成功，已自动登录',
    },
    200,
    { 'set-cookie': session.setCookie }
  );
}
