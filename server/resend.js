/* 简课时 · Resend 邮箱验证码发送模块 */

export async function sendOtpEmail(env, { to, code, isNewUser }) {
  if (!env || !env.RESEND_API_KEY) {
    throw new Error('未配置 RESEND_API_KEY，请在 Cloudflare Pages 环境变量中填写');
  }

  const from = (env.RESEND_FROM || '').trim() || '简课时 <onboarding@resend.dev>';
  const actionLabel = isNewUser ? '注册并登录' : '登录';
  const subject = `【简课时】你的${actionLabel}验证码：${code}`;
  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;max-width:460px;margin:0 auto;padding:24px;color:#1b2330;background:#ffffff;border:1px solid #e6e9ef;border-radius:16px;">
      <div style="font-size:18px;font-weight:700;margin-bottom:12px;">简课时 · 邮箱验证码</div>
      <p style="font-size:14px;line-height:1.6;color:#475467;margin:0 0 16px;">你正在使用此邮箱${actionLabel}简课时云端同步。请在 10 分钟内输入以下 6 位验证码：</p>
      <div style="font-size:30px;font-weight:700;letter-spacing:8px;text-align:center;padding:16px 12px;background:#eef1f6;border-radius:12px;color:#2a43b5;margin:0 0 16px;">${code}</div>
      <p style="font-size:12px;line-height:1.6;color:#667085;margin:0;">如果这不是你本人操作，请直接忽略这封邮件。</p>
    </div>
  `.trim();
  const text = `【简课时】你的${actionLabel}验证码是：${code}（10 分钟内有效）。如果不是本人操作请忽略。`;

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      html,
      text,
    }),
  });

  if (!response.ok) {
    let detail = '';
    try {
      const body = await response.json();
      detail = body.message || body.error || JSON.stringify(body);
    } catch {
      detail = await response.text();
    }
    throw new Error(`Resend 发信失败（HTTP ${response.status}）：${detail}`);
  }

  return response.json();
}
