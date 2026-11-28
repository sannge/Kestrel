// The tools Kestrel offers every brain. Same list, same checks, whichever model is thinking.
import { z } from 'zod';
import { listFiles, readFile, writeFile } from './files.ts';
import { runCommand } from './shell.ts';
import { fetchUrl } from './web.ts';
import { remember, searchMemory } from './memory.ts';
import type { Tool } from './tool.ts';

export const TOOLS: Tool[] = [readFile, listFiles, writeFile, runCommand, fetchUrl, searchMemory, remember];
export const jsonSchema = (t: Tool) => z.toJSONSchema(t.schema, { io: 'input' }) as Record<string, unknown>;
export type { Tool, ToolCtx } from './tool.ts';
