// The tools Kestrel offers every brain. Same list, same checks, whichever model is thinking.
import { z } from 'zod';
import { listFiles, readFile, viewImage, writeFile } from './files.ts';
import { runCommand } from './shell.ts';
import { fetchUrl, webSearch } from './web.ts';
import { forgetFact, remember, searchMemory } from './memory.ts';
import { forgetSkill, saveSkill, useSkill } from './skills.ts';
import { searchFiles } from './find.ts';
import { openThing } from './open.ts';
import { cancelSchedule, listSchedule, remindMe, scheduleTask } from './schedule.ts';
import type { Tool } from './tool.ts';

export const TOOLS: Tool[] = [readFile, viewImage, listFiles, searchFiles, writeFile, runCommand, openThing, fetchUrl, webSearch, searchMemory, remember, forgetFact, useSkill, saveSkill, forgetSkill, remindMe, scheduleTask, listSchedule, cancelSchedule];
export const jsonSchema = (t: Tool) => z.toJSONSchema(t.schema, { io: 'input' }) as Record<string, unknown>;
export type { Tool, ToolCtx } from './tool.ts';
