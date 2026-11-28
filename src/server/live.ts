// Gemini Live voice mode. The API key stays on this computer: Kestrel mints a one-use token, locked to Kestrel's
// own setup (model, instructions, tools), and only that token goes to the browser. Tool calls come back to Session.call.
import type { Tool } from '../tools/index.ts';
import { jsonSchema } from '../tools/index.ts';

const API = 'https://generativelanguage.googleapis.com';
export const LIVE_WS = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained';
let cachedModel: string | null = null;

/** Newest model that speaks the Live protocol, preferring native audio; asked of Google, not hard-coded. */
export async function pickLiveModel(key: string, f: typeof fetch = fetch): Promise<string> {
  if (cachedModel) return cachedModel;
  const r = await f(`${API}/v1beta/models?pageSize=1000`, { headers: { 'x-goog-api-key': key } });
  if (!r.ok) throw new Error(r.status === 400 || r.status === 403 ? 'Google did not accept that Gemini API key.' : `Google answered ${r.status}.`);
  const models = ((await r.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] }).models ?? [];
  const live = models.filter((m) => m.supportedGenerationMethods?.includes('bidiGenerateContent')).map((m) => m.name);
  const best = live.find((n) => /native-audio/.test(n) && !/thinking/.test(n)) ?? live[0];
  if (!best) throw new Error('This Gemini key has no voice (Live) model available.');
  return (cachedModel = best);
}

/** `handle` carries a talk on from the last connection; the sliding window keeps a long talk under the context limit. */
export function liveSetup(model: string, system: string, tools: Tool[], handle?: string) {
  return {
    model, generationConfig: { responseModalities: ['AUDIO'] },
    sessionResumption: handle ? { handle } : {}, contextWindowCompression: { slidingWindow: {} },
    systemInstruction: { parts: [{ text: `${system}\nYou are speaking out loud: answer in one or two short sentences.` }] },
    tools: [{ functionDeclarations: tools.map((t) => { const { $schema: _, ...schema } = jsonSchema(t); return { name: t.name, description: t.description, parametersJsonSchema: schema }; }) }],
    inputAudioTranscription: {}, outputAudioTranscription: {},
  };
}

/** One session, starting within a minute, lasting at most 30 minutes. */
export async function mintLiveToken(key: string, setup: ReturnType<typeof liveSetup>, f: typeof fetch = fetch): Promise<string> {
  const now = Date.now();
  const r = await f(`${API}/v1alpha/auth_tokens`, {
    method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({ uses: 1, expireTime: new Date(now + 30 * 60_000).toISOString(), newSessionExpireTime: new Date(now + 60_000).toISOString(), bidiGenerateContentSetup: setup }),
  });
  if (!r.ok) throw new Error(`Could not start voice mode (Google answered ${r.status}).`);
  return ((await r.json()) as { name: string }).name;
}
