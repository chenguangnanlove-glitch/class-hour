import {
  OTP_COOLDOWN_SECONDS,
  OTP_TTL_SECONDS,
  errorJson,
  generateId,
  generateOtpCode,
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
import { sendOtpEmail } from '../../../server/mailer.js';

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

  const inviteCode = normalizeInviteCode(body.inviteCode || '');
  const nowDate = new Date();
  const now = nowDate.toISOString();

  const existingUser = await env.DB.prepare(
    'SELECT id, email, status FROM users WHERE email = ?'
  )
    .bind(email)
    .first();

  if (existingUser && existingUser.status === 'blocked') {
    return errorJson('该账号已被管理员拉黑，无法登录', 403, 'ACCOUNT_BLOCKED');
  }

  const registrationMode = await getRegistrationMode(env);
  const isNewUser = !existingUser;
  const isAdmin = isAdminEmail(email, env);

  if (isNewUser && registrationMode === 'invite_only' && !isAdmin) {
    if (!inviteCode) {
      return errorJson(
        '当前已关闭公开注册，新用户输入邀请码后才能注册',
        403,
        'INVITE_REQUIRED',
        { registrationMode }
      );
    }

    const invite = await env.DB.prepare(
      'SELECT code, status, expires_at FROM invite_codes WHERE code = ?'
    )
      .bind(inviteCode)
      .first();

    if (!invite || invite.status !== 'unused' || (invite.expires_at && invite.expires_at <= now)) {
      return errorJson('邀请码无效、已被使用或已作废，请联系管理员获取新邀请码', 400, 'INVALID_INVITE');
    }
  }

  // 发送频率限制
  const latestOtp = await env.DB.prepare(
    'SELECT created_at FROM otp_codes WHERE email = ? ORDER BY created_at DESC LIMIT 1'
  )
    .bind(email)
    .first();

  if (latestOtp) {
    const elapsedSec = (nowDate.getTime() - Date.parse(latestOtp.created_at)) / 1000;
    if (elapsedSec < OTP_COOLDOWN_SECONDS) {
      const retryAfter = Math.max(1, Math.ceil(OTP_COOLDOWN_SECONDS - elapsedSec));
      return errorJson(`发送太频繁，请 ${retryAfter} 秒后再试`, 429, 'RATE_LIMITED', { retryAfter });
    }
  }

  const otpId = generateId('otp');
  const code = generateOtpCode();
  const codeHash = await sha256Hex(`${email}:${code}:${getSecret(env)}`);
  const expiresAt = new Date(nowDate.getTime() + OTP_TTL_SECONDS * 1000).toISOString();

  await env.DB.prepare(
    `INSERT INTO otp_codes (id, email, code_hash, purpose, invite_code, attempts, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
  )
    .bind(otpId, email, codeHash, isNewUser ? 'register' : 'login', inviteCode || null, now, expiresAt)
    .run();

  try {
    await sendOtpEmail(env, { to: email, code, isNewUser });
  } catch (err) {
    await env.DB.prepare('DELETE FROM otp_codes WHERE id = ?').bind(otpId).run();
    return errorJson(err.message || '验证码发送失败，请稍后重试', 502, 'EMAIL_SEND_FAILED');
  }

  return json({
    ok: true,
    isNewUser,
    registrationMode,
    expiresIn: OTP_TTL_SECONDS,
    cooldown: OTP_COOLDOWN_SECONDS,
    message: '验证码已发送到你的邮箱，10 分钟内有效',
  });
}
