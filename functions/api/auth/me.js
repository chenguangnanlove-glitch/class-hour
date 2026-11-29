import { getSession, json } from '../../_lib/auth.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const session = await getSession(env, request);
  return json({ ok: true, email: session ? session.email : null });
}
