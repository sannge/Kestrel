// The permission mode: what each tier of step does. Hard blocks hold in every mode; the mode only decides the asks.
//   auto      safe and middle steps run; destructive or outbound-risky steps ask (the default, like Claude Code's auto mode)
//   allow     nothing asks, everything not blocked runs (opt-in; the audit log and backups still record it all)
//   ask       every middle step asks, and any change with outside text in the chat asks (Kestrel before modes)
//   readonly  only reads run; every change is refused
import { ask, block, review, safe, verdict, worst, type Verdict } from './verdict.ts';
import type { Effect, Taint } from './taint.ts';

export const MODES = ['auto', 'allow', 'ask', 'readonly'] as const;
export type Mode = (typeof MODES)[number];
/** Words that make a control or a tool a step that speaks, pays or deletes for the user. */
export const DANGER = /\b(send|submit|post|publish|reply|forward|share|invite|delete|remove|erase|trash|wipe|pay|purchase|buy|order|checkout|transfer|withdraw|confirm|sign|accept|agree|merge|deploy|uninstall)\b/i;
const READS = /^(get|list|search|read|fetch|find|query|show|view|describe|lookup|count|status)\b/i;
const SECRET = /\b(sk-[a-z0-9_-]{16,}|ghp_[a-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[abp]-[a-z0-9-]+)|\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b/i;

/** A tool from a tool server, judged by its name: read-like runs, speaking or deleting asks, the rest is the middle tier. */
export const byName = (name: string, what: string): Verdict => {
  const words = name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_.-]/g, ' '); // deleteFile, send_message, files.read
  return DANGER.test(words) ? ask(what) : READS.test(words) ? safe() : review(what);
};

/** The leak check for anything going out: stops what looks like a leak, lets routine calls through. */
function outbound(args: unknown, t: Taint['state']): Verdict {
  const s = JSON.stringify(args ?? {}), mine = t.private.slice(0, 2).join(', ');
  if (!t.private.length) return safe();
  if (t.untrusted.length) return ask(`Text from ${t.untrusted[0]} could be steering me while your private data (${mine}) is in this chat, so sending this out asks first.`);
  if (s.length > 500 || /[A-Za-z0-9+/=_-]{120,}/.test(s)) return ask(`That sends a lot of text out while your private data (${mine}) is in this chat, so it asks first.`);
  return safe();
}

/** What a step does in this mode, from its own check. Every reason is kept, so the audit log shows why it ran or asked. */
export function decide(mode: Mode, v: Verdict, effect: Effect, args: unknown, taint: Taint, unattended: boolean, watched = false): Verdict {
  const t = taint.state;
  if (effect === 'egress' && SECRET.test(JSON.stringify(args ?? {}))) return block('That would send out what looks like a key or card number.');
  if (v.level === 'block') return v;
  if (mode === 'readonly' && effect !== 'read') return block('Kestrel is in Read only mode, so it only looks. Change the mode in Settings to let it act.');
  if (mode === 'allow') return safe().level === v.level ? v : verdict('safe', `allowed (Allow everything): ${v.reason}`);
  if (mode !== 'auto') return worst(v.level === 'review' ? ask(v.reason) : v, taint.gate(effect));
  const w = worst(v, effect === 'egress' ? outbound(args, t) : safe(), effect === 'remember' && t.untrusted.length ? taint.gate(effect) : safe());
  if (w.level !== 'review') return w;
  // A step the user watches happen on their own screen isn't raised (its sending, paying and deleting ask anyway).
  if (effect !== 'read' && t.untrusted.length && !watched) return ask(`${w.reason} Text from ${t.untrusted[0]} is in this chat and could be steering me, so this asks.`);
  if (effect !== 'read' && unattended) return ask(w.reason);
  return verdict('safe', `auto: ${w.reason}`);
}
