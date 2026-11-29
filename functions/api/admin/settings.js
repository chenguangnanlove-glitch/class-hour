import {
  errorJson,
  getRegistrationMode,
  json,
  readJson,
  requireAdmin,
  setRegistrationMode,
} from '../../../server/core.js';

export async function onRequestGet({ request, env }) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const registrationMode = await getRegistrationMode(env);
  return json({ ok: true, registrationMode });
}

export async function onRequestPatch({ request, env }) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const body = await readJson(request);
  if (!body || !['open', 'invite_only'].includes(body.registrationMode)) {
    return errorJson('注册模式参数有误（仅支持 open / invite_only）', 400, 'INVALID_MODE');
  }

  const registrationMode = await setRegistrationMode(env, body.registrationMode);
  return json({ ok: true, registrationMode });
}
