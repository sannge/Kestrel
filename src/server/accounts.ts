// Settings' Connections panel: subscription sign-in and status, and the Test buttons. Every route here sits behind
// the same cookie and origin checks as the rest of the app (see http.ts).
import type { App } from '../core/app.ts';
import { accountStatus, isProviderPage, logout, startLogin, type AccountId, type Login } from '../brains/accounts.ts';
import { runCheck, type CheckId } from '../core/checks.ts';
import { getSecret } from '../config/secrets.ts';
import { openExternal } from './window.ts';
import { cleanEmbed, cleanLocal } from '../config/dirs.ts';
import { makeEmbedder } from '../memory/embed.ts';
import nodePath from 'node:path';

/** Embeds one sentence with the settings on screen (before saving) and checks the vector size. */
async function embedTest(app: App, b: Record<string, any>): Promise<{ ok: boolean; text: string }> {
  try {
    const cfg = cleanEmbed(b.embed), e = makeEmbedder(cfg, nodePath.join(app.dir, 'models'), getSecret('embed_api_key') ?? undefined);
    const start = Date.now(), [v] = await e.embed(['Kestrel embedding test']);
    if (v?.length !== e.dim) return { ok: false, text: `The model returned ${v?.length ?? 0} numbers, not ${e.dim}. Set the vector size to ${v?.length ?? '?'}.` };
    return { ok: true, text: cfg.kind === 'builtin' && e.id.startsWith('hash') ? 'The built-in model is not installed, so basic search is used.' : `Works: ${e.id} in ${Date.now() - start} ms.` };
  } catch (err) { return { ok: false, text: (err as Error).message.slice(0, 300) }; }
}

/** Is the model server up, and does it have the model? Ollama names "qwen3" as "qwen3:latest", so either counts. */
export async function localTest(b: Record<string, any>, fetcher: typeof fetch = fetch): Promise<{ ok: boolean; text: string }> {
  try {
    const { url, model } = cleanLocal(b.local), key = getSecret('local_api_key');
    const r = await fetcher(`${url}/models`, { headers: key ? { authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(5000) });
    if (!r.ok) return { ok: false, text: `The server answered ${r.status}.` };
    const ids: string[] = ((await r.json()).data ?? []).map((m: { id: string }) => m.id);
    return ids.some((id) => id === model || id === `${model}:latest`) ? { ok: true, text: `Works: ${model} is ready.` }
      : { ok: false, text: ids.length ? `No model named ${model}. It has: ${ids.slice(0, 8).join(', ')}.` : `The server has no models yet. In Ollama: ollama pull ${model}` };
  } catch (err) { return { ok: false, text: /fetch failed|ECONNREFUSED|timeout/i.test(String(err)) ? 'Nothing answered there. Is Ollama or LM Studio running?' : (err as Error).message.slice(0, 300) }; }
}

export function accountRoutes(app: App) {
  const logins = new Map<AccountId, Login>(), pages = new Map<AccountId, string>();
  const all = async () => {
    const [claude, chatgpt] = await Promise.all([accountStatus('claude'), accountStatus('chatgpt')]);
    return { claude, chatgpt, gemini: { connected: !!getSecret('gemini_api_key'), detail: getSecret('gemini_api_key') ? 'Key saved' : 'No key yet' } };
  };
  return async (path: string, b: Record<string, any>): Promise<[number, unknown]> => {
    const id = b.id as AccountId;
    if (path === '/api/accounts') return [200, await all()];
    if (path === '/api/accounts/local-test') return [200, await localTest(b)];
    if (path === '/api/accounts/embed-test') return [200, await embedTest(app, b)];
    if (path === '/api/accounts/test') return ['claude', 'chatgpt', 'gemini'].includes(b.id) ? [200, await runCheck(b.id as CheckId)] : [400, {}];
    if (id !== 'claude' && id !== 'chatgpt') return [400, {}];
    switch (path) {
      case '/api/accounts/login': {
        logins.get(id)?.cancel();
        let login: Login | undefined; // unset only during startLogin's own first 'started' event
        login = startLogin(id, ({ url, ...e }) => {
          if (login && logins.get(id) !== login) return; // a cancelled earlier sign-in: never report over the newer one
          if (url) pages.set(id, url);
          if (e.state === 'done' || e.state === 'failed') logins.delete(id);
          app.emit({ type: 'login', ...e });
        });
        logins.set(id, login);
        return [202, {}];
      }
      case '/api/accounts/open': { const u = pages.get(id); if (!u || !isProviderPage(u)) return [404, {}]; openExternal(u); return [200, {}]; }
      case '/api/accounts/code': logins.get(id)?.code(String(b.code ?? '').slice(0, 2000)); return [200, {}];
      case '/api/accounts/cancel': logins.get(id)?.cancel(); return [200, {}];
      case '/api/accounts/logout': await logout(id); return [200, await all()];
      default: return [404, { error: 'not found' }];
    }
  };
}
