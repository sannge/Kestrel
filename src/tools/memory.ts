// Memory tools: search notes, and save a fact. A fact that looks like a password or key is refused outright.
import { z } from 'zod';
import { ask, block, safe } from '../safety/index.ts';
import { defineTool } from './tool.ts';

export const LOOKS_SECRET = /\b(sk-[a-z0-9_-]{16,}|ghp_[a-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[abp]-[a-z0-9-]+)|\b(password|passcode|pin)\s*(is|:|=)\s*\S+|\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b/i;

export const searchMemory = defineTool({
  name: 'search_memory', effect: 'read', description: "Search the user's notes and saved facts by words and by meaning.",
  schema: z.object({ query: z.string().min(1).max(500), k: z.number().int().min(1).max(20).default(5) }),
  check: () => safe(),
  async run({ query, k }, ctx) {
    await ctx.memory.sync();
    const hits = await ctx.memory.search(query, k);
    if (hits.length) ctx.taint.markPrivate('your notes');
    return hits.length ? hits.map((h) => `[${h.path}:${h.line}] ${h.heading}\n${h.text}`).join('\n\n---\n\n') : 'Nothing in your notes matches that.';
  },
});

export const remember = defineTool({
  name: 'remember', effect: 'remember', description: 'Save one short fact the user told you to remember, into today\'s inbox note.',
  schema: z.object({ fact: z.string().min(3).max(1000) }),
  check: ({ fact }) => (LOOKS_SECRET.test(fact) ? block('That looks like a password, key or card number, and those never go into notes.') : safe()),
  async run({ fact }, ctx) { return `Saved to ${await ctx.memory.remember(fact)}.`; },
});

export const forgetFact = defineTool({
  name: 'forget_fact', effect: 'write', description: 'Remove saved facts that contain some words (from the inbox notes that remember writes). Asks the user first.',
  schema: z.object({ text: z.string().min(3).max(500) }),
  check: ({ text }) => ask(`Removes every saved fact that contains "${text}".`),
  async run({ text }, ctx) {
    const gone = await ctx.memory.forget(text);
    return gone.length ? `Removed ${gone.length}:\n${gone.map((g) => `- ${g}`).join('\n')}` : `No saved fact contains "${text}".`;
  },
});
