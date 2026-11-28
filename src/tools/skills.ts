// Skills: how-tos the user keeps in their notes (Skills/<name>/SKILL.md, the same layout Claude uses), so every brain
// can follow them. Saving or removing one asks first; a skill learned while web text is in the chat asks too (taint).
import fs from 'node:fs';
import nodePath from 'node:path';
import { z } from 'zod';
import { ask, block, safe } from '../safety/index.ts';
import { LOOKS_SECRET } from './memory.ts';
import { clip, defineTool } from './tool.ts';

export interface Skill { name: string; description: string }
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/, 'use lowercase letters, digits and dashes');
const dir = (notes: string, name = '') => nodePath.join(notes, 'Skills', name);
const file = (notes: string, name: string) => nodePath.join(dir(notes, name), 'SKILL.md');
const field = (text: string, key: string) => text.match(new RegExp(`^---[\\s\\S]*?^${key}:\\s*(.+)$[\\s\\S]*?^---`, 'm'))?.[1]?.trim() ?? '';

export function listSkills(notes: string): Skill[] {
  let names: string[] = [];
  try { names = fs.readdirSync(dir(notes), { withFileTypes: true }).filter((d) => d.isDirectory() && slug.safeParse(d.name).success).map((d) => d.name).sort(); } catch { return []; }
  return names.flatMap((name) => { try { return [{ name, description: field(fs.readFileSync(file(notes, name), 'utf8'), 'description').slice(0, 300) }]; } catch { return []; } });
}

/** What the brain is told at the start of a chat: the user's own AGENTS.md, and which skills exist. */
export function notesContext(notes: string): string {
  let agents = '';
  try { agents = fs.readFileSync(nodePath.join(notes, 'AGENTS.md'), 'utf8').trim().slice(0, 8000); } catch { /* none yet */ }
  const skills = listSkills(notes).map((s) => `- ${s.name}: ${s.description}`).join('\n');
  return [agents && `The user's own standing notes for you (AGENTS.md in their notes):\n${agents}`, skills && `Skills you can follow (load one with use_skill before doing that kind of task):\n${skills}`].filter(Boolean).join('\n\n');
}

export const useSkill = defineTool({
  name: 'use_skill', effect: 'read', description: "Load one of the user's skills (a saved how-to) by name, then follow it.",
  schema: z.object({ name: slug }),
  check: () => safe(),
  async run({ name }, ctx) {
    try { return clip(await fs.promises.readFile(file(ctx.memory.notes, name), 'utf8')); } catch { return `There is no skill called ${name}. Skills: ${listSkills(ctx.memory.notes).map((s) => s.name).join(', ') || 'none yet'}.`; }
  },
});

export const saveSkill = defineTool({
  name: 'save_skill', effect: 'write',
  description: 'Save a skill: a short how-to that later chats will follow, such as the steps for a weekly report. Asks the user first.',
  schema: z.object({ name: slug, description: z.string().min(3).max(300), steps: z.string().min(3).max(20_000) }),
  check: ({ name, description, steps }) => LOOKS_SECRET.test(description + steps) ? block('That skill holds what looks like a password, key or card number.') : ask(`Saves a skill called ${name} that later chats will follow: ${description}`),
  async run({ name, description, steps }, ctx) {
    await fs.promises.mkdir(dir(ctx.memory.notes, name), { recursive: true });
    await fs.promises.writeFile(file(ctx.memory.notes, name), `---\nname: ${name}\ndescription: ${description.replace(/\s+/g, ' ')}\n---\n\n${steps.trim()}\n`);
    return `Saved the ${name} skill.`;
  },
});

export const forgetSkill = defineTool({
  name: 'forget_skill', effect: 'write', description: 'Remove one of the user\'s skills. Asks the user first.',
  schema: z.object({ name: slug }),
  check: ({ name }) => ask(`Removes the ${name} skill.`),
  async run({ name }, ctx) {
    if (!fs.existsSync(file(ctx.memory.notes, name))) return `There is no skill called ${name}.`;
    await fs.promises.rm(dir(ctx.memory.notes, name), { recursive: true, force: true });
    return `Removed the ${name} skill.`;
  },
});
