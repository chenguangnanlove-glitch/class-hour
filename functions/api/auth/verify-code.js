import {
  OTP_MAX_ATTEMPTS,
  SESSION_TTL_SECONDS,
  buildSessionCookie,
  errorJson,
  generateId,
  generateToken,
  getRegistrationMode,
  getSecret,
  isAdminEmail,
  isValidEmail,
  json,
  normalizeEmail,
  normalizeInviteCode,
  readJson,
  sha256Hex,
} from '../../../server/core.js';

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) {
    return errorJson('云端数据库尚未配置（缺少 DB 绑定）', 503, 'DB_NOT_CONFIGURED');
  }

  const body = await readJson(request);
  if (!body) return errorJson('请求格式有误', 400, 'INVALID_JSON');

  const email = normalizeEmail(body.email);
  const code = String(body.code || '').trim();
  if (!isValidEmail(email)) {
    return errorJson('请输入正确的邮箱地址', 400, 'INVALID_EMAIL');
  }
  if (!/^\d{6}$/.test(code)) {
    return errorJson('请输入 6 位数字验证码', 400, 'INVALID_OTP');
  }

  const nowDate = new Date();
  const now = nowDate.toISOString();

  const otpRow = await env.DB.prepare(
    `SELECT id, code_hash, invite_code, attempts, expires_at
     FROM otp_codes
     WHERE email = ? AND used_at IS NULL AND expires_at > ?
     ORDER BY created_at DESC
     LIMIT 1`
  )
    .bind(email, now)
    .first();

  if (!otpRow) {
    return errorJson('验证码已过期或不存在，请重新发送', 400, 'OTP_EXPIRED');
  }

  if (otpRow.attempts >= OTP_MAX_ATTEMPTS) {
    return errorJson('验证码错误次数过多，请重新获取验证码', 429, 'OTP_LOCKED');
  }

  const expectedHash = await sha256Hex(`${email}:${code}:${getSecret(env)}`);
  if (expectedHash !== otpRow.code_hash) {
    await env.DB.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?')
      .bind(otpRow.id)
      .run();
    return errorJson('验证码不正确，请核对后重试', 400, 'INVALID_OTP');
  }

  // 检查用户状态或完成注册
  let user = await env.DB.prepare(
    'SELECT id, email, status, invited_by_code, created_at, last_login_at FROM users WHERE email = ?'
  )
    .bind(email)
    .first();

  const registrationMode = await getRegistrationMode(env);
  const isAdmin = isAdminEmail(email, env);
  let isNewUser = false;

  if (user) {
    if (user.status === 'blocked') {
      return errorJson('该账号已被管理员拉黑，无法登录', 403, 'ACCOUNT_BLOCKED');
    }
    await env.DB.prepare('UPDATE users SET last_login_at = ? WHERE id = ?')
      .bind(now, user.id)
      .run();
    user.last_login_at = now;
  } else {
    isNewUser = true;
    const inviteCode = normalizeInviteCode(body.inviteCode || otpRow.invite_code || '');
    let claimedCode = null;

    if (registrationMode === 'invite_only' && !isAdmin) {
      if (!inviteCode) {
        return errorJson('当前已关闭公开注册，需要输入有效邀请码才能注册', 403, 'INVITE_REQUIRED', {
          registrationMode,
        });
      }
      const claim = await env.DB.prepare(
        `UPDATE invite_codes
         SET status = 'used', used_by_email = ?, used_at = ?
         WHERE code = ? AND status = 'unused' AND (expires_at IS NULL OR expires_at > ?)`
      )
        .bind(email, now, inviteCode, now)
        .run();

      if (!claim.meta || claim.meta.changes !== 1) {
        return errorJson('邀请码无效、已被使用或已作废', 400, 'INVALID_INVITE');
      }
      claimedCode = inviteCode;
    } else if (inviteCode) {
      // 公开注册模式下若附带了有效邀请码，也顺便标记已使用以便溯源
      const claim = await env.DB.prepare(
        `UPDATE invite_codes
         SET status = 'used', used_by_email = ?, used_at = ?
         WHERE code = ? AND status = 'unused' AND (expires_at IS NULL OR expires_at > ?)`
      )
        .bind(email, now, inviteCode, now)
        .run();
      if (claim.meta && claim.meta.changes === 1) {
        claimedCode = inviteCode;
      }
    }

    const userId = generateId('usr');
    await env.DB.prepare(
      `INSERT INTO users (id, email, status, invited_by_code, created_at, last_login_at)
       VALUES (?, ?, 'active', ?, ?, ?)`
    )
      .bind(userId, email, claimedCode, now, now)
      .run();

    user = {
      id: userId,
      email,
      status: 'active',
      invited_by_code: claimedCode,
      created_at: now,
      last_login_at: now,
    };
  }

  // 标记验证码已使用
  await env.DB.prepare('UPDATE otp_codes SET used_at = ? WHERE id = ?')
    .bind(now, otpRow.id)
    .run();

  // 签发会话 Cookie
  const rawToken = generateToken();
  const tokenHash = await sha256Hex(`${rawToken}:${getSecret(env)}`);
  const sessionId = generateId('ses');
  const sessionExpiresAt = new Date(nowDate.getTime() + SESSION_TTL_SECONDS * 1000).toISOString();

  await env.DB.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(sessionId, user.id, tokenHash, now, sessionExpiresAt, now)
    .run();

  const ledger = await env.DB.prepare('SELECT updated_at FROM ledgers WHERE user_id = ?')
    .bind(user.id)
    .first();

  return json(
    {
      ok: true,
      isNewUser,
      registrationMode,
      user: {
        id: user.id,
        email: user.email,
        status: user.status,
        isAdmin,
        invitedByCode: user.invited_by_code || null,
        createdAt: user.created_at,
        lastLoginAt: user.last_login_at,
        ledgerUpdatedAt: ledger ? ledger.updated_at : null,
      },
    },
    200,
    { 'set-cookie': buildSessionCookie(request, rawToken) }
  );
}
