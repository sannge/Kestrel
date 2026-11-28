// Every policy check answers with one of four levels. Strictness is ordered so checks can be combined with `worst`.
// review is the middle tier: a step that is usually fine, which the mode decides (auto runs it, Ask every time asks).
export const SAFE = 'safe';
export const REVIEW = 'review';
export const ASK = 'ask';
export const BLOCK = 'block';
export type Level = typeof SAFE | typeof REVIEW | typeof ASK | typeof BLOCK;

export interface Verdict {
  level: Level;
  reason: string;
}

const RANK: Record<Level, number> = { safe: 0, review: 1, ask: 2, block: 3 };

export const verdict = (level: Level, reason = ''): Verdict => ({ level, reason });
export const safe = (): Verdict => verdict(SAFE);
export const review = (reason: string): Verdict => verdict(REVIEW, reason);
export const ask = (reason: string): Verdict => verdict(ASK, reason);
export const block = (reason: string): Verdict => verdict(BLOCK, reason);

/** The strictest of several verdicts; the first reason at that level wins. */
export function worst(...all: Verdict[]): Verdict {
  return all.reduce((a, b) => (RANK[b.level] > RANK[a.level] ? b : a), safe());
}

export const stricter = (a: Level, b: Level): boolean => RANK[a] > RANK[b];
