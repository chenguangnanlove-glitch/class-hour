/* 简课时 · 邮件发送层
 *
 * 支持多家服务商，通过环境变量 MAIL_PROVIDER 切换：
 *   resend    Resend（默认，需验证域名才能发给任意邮箱）
 *   brevo     Brevo / Sendinblue（支持单发件人验证，无需域名）
 *   sendgrid  SendGrid（Single Sender Verification，无需域名）
 *   mailjet   Mailjet（单发件人验证，无需域名）
 *
 * 统一签名 sendOtpEmail(env, { to, code, isNewUser })，调用方无需改动。
 */

function buildOtpContent({ code, isNewUser }) {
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
  return { subject, html, text };
}

/* 从环境变量取出错误详情，避免直接抛原始响应体给前端 */
async function describeFailure(response) {
  let detail = '';
  try {
    const body = await response.text();
    try {
      const json = JSON.parse(body);
      detail = json.message || json.error || json.errors?.[0]?.message || body;
    } catch {
      detail = body;
    }
  } catch {
    detail = '';
  }
  return String(detail).slice(0, 300);
}

function normalizeFrom(raw, fallbackName = '简课时') {
  const value = (raw || '').trim();
  if (!value) return { email: '', name: fallbackName };
  // 支持 "名字 <邮箱>" 和纯邮箱两种写法
  const match = value.match(/^(.*?)\s*<([^>]+)>\s*$/);
  if (match) return { name: match[1].trim() || fallbackName, email: match[2].trim() };
  return { email: value, name: fallbackName };
}

async function sendViaResend(env, { to, subject, html, text }) {
  if (!env.RESEND_API_KEY) {
    throw new Error('未配置 RESEND_API_KEY，请在 Cloudflare Pages 环境变量中填写');
  }
  const from = (env.RESEND_FROM || '').trim() || '简课时 <onboarding@resend.dev>';
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ from, to: [to], subject, html, text }),
  });
  if (!response.ok) {
    throw new Error(`Resend 发信失败（HTTP ${response.status}）：${await describeFailure(response)}`);
  }
  return response.json();
}

async function sendViaBrevo(env, { to, subject, html, text }) {
  if (!env.BREVO_API_KEY) {
    throw new Error('未配置 BREVO_API_KEY，请在 Cloudflare Pages 环境变量中填写');
  }
  const from = normalizeFrom(env.MAIL_FROM || env.RESEND_FROM);
  if (!from.email) throw new Error('未配置 MAIL_FROM（发件邮箱）');
  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': env.BREVO_API_KEY,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      sender: { name: from.name, email: from.email },
      to: [{ email: to }],
      subject,
      htmlContent: html,
      textContent: text,
    }),
  });
  if (!response.ok) {
    throw new Error(`Brevo 发信失败（HTTP ${response.status}）：${await describeFailure(response)}`);
  }
  return response.json().catch(() => ({}));
}

async function sendViaSendGrid(env, { to, subject, html, text }) {
  if (!env.SENDGRID_API_KEY) {
    throw new Error('未配置 SENDGRID_API_KEY，请在 Cloudflare Pages 环境变量中填写');
  }
  const from = normalizeFrom(env.MAIL_FROM || env.RESEND_FROM);
  if (!from.email) throw new Error('未配置 MAIL_FROM（发件邮箱）');
  const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.SENDGRID_API_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      personalizations: [{ to: [{ email: to }] }],
      from: { email: from.email, name: from.name },
      subject,
      content: [
        { type: 'text/plain', value: text },
        { type: 'text/html', value: html },
      ],
    }),
  });
  // SendGrid 成功返回 202 且响应体为空
  if (!response.ok) {
    throw new Error(`SendGrid 发信失败（HTTP ${response.status}）：${await describeFailure(response)}`);
  }
  return { ok: true };
}

async function sendViaMailjet(env, { to, subject, html, text }) {
  const key = env.MAILJET_API_KEY;
  const secret = env.MAILJET_SECRET_KEY;
  if (!key || !secret) {
    throw new Error('未配置 MAILJET_API_KEY / MAILJET_SECRET_KEY');
  }
  const from = normalizeFrom(env.MAIL_FROM || env.RESEND_FROM);
  if (!from.email) throw new Error('未配置 MAIL_FROM（发件邮箱）');
  const auth = btoa(`${key}:${secret}`);
  const response = await fetch('https://api.mailjet.com/v3.1/send', {
    method: 'POST',
    headers: {
      authorization: `Basic ${auth}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      Messages: [
        {
          From: { Email: from.email, Name: from.name },
          To: [{ Email: to }],
          Subject: subject,
          TextPart: text,
          HTMLPart: html,
        },
      ],
    }),
  });
  if (!response.ok) {
    throw new Error(`Mailjet 发信失败（HTTP ${response.status}）：${await describeFailure(response)}`);
  }
  return response.json().catch(() => ({}));
}

const PROVIDERS = {
  resend: sendViaResend,
  brevo: sendViaBrevo,
  sendgrid: sendViaSendGrid,
  mailjet: sendViaMailjet,
};

export async function sendOtpEmail(env, { to, code, isNewUser }) {
  const provider = String((env && env.MAIL_PROVIDER) || 'resend').trim().toLowerCase();
  const send = PROVIDERS[provider];
  if (!send) {
    throw new Error(
      `未知的 MAIL_PROVIDER「${provider}」，可选：${Object.keys(PROVIDERS).join(' / ')}`
    );
  }
  const content = buildOtpContent({ code, isNewUser });
  return send(env, { to, ...content });
}
