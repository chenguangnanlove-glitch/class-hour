import { isAdminEmail, json, requireAdmin } from '../../../server/core.js';

export async function onRequestGet({ request, env }) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const { results } = await env.DB.prepare(
    `SELECT
       u.id,
       u.email,
       u.status,
       u.invited_by_code,
       u.created_at,
       u.last_login_at,
       u.blocked_at,
       u.note,
       u.password_hash,
       l.updated_at AS ledger_updated_at
     FROM users u
     LEFT JOIN ledgers l ON l.user_id = u.id
     ORDER BY COALESCE(u.last_login_at, u.created_at) DESC, u.created_at DESC`
  ).all();

  const users = (results || []).map(row => ({
    id: row.id,
    email: row.email,
    status: row.status,
    isAdmin: isAdminEmail(row.email, env),
    isSelf: row.id === auth.user.id,
    hasPassword: Boolean(row.password_hash),
    invitedByCode: row.invited_by_code || null,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at || null,
    blockedAt: row.blocked_at || null,
    ledgerUpdatedAt: row.ledger_updated_at || null,
    note: row.note || '',
  }));

  const stats = {
    total: users.length,
    active: users.filter(u => u.status === 'active').length,
    blocked: users.filter(u => u.status === 'blocked').length,
  };

  return json({ ok: true, users, stats });
}
