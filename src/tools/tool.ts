// What a tool is: a schema the model must satisfy, the effect it has, a safety check, and the work itself.
import type { z } from 'zod';
import type { Effect, Taint, Verdict } from '../safety/index.ts';
import type { Memory } from '../memory/store.ts';
import type { Jobs } from '../core/jobs.ts';

export interface ToolCtx {
  home: string; cwd: string; win: boolean; readOnly: string[]; own: string | null;
  memory: Memory; taint: Taint; signal: AbortSignal; jobs?: Jobs;
}
export interface Tool<S extends z.ZodObject = z.ZodObject> {
  name: string; description: string; schema: S; effect: Effect;
  check(args: z.infer<S>, ctx: ToolCtx): Verdict | Promise<Verdict>;
  run(args: z.infer<S>, ctx: ToolCtx): Promise<string>;
}
export const defineTool = <S extends z.ZodObject>(t: Tool<S>): Tool => t as unknown as Tool;
export const MAX_OUTPUT = 30_000;
export const clip = (s: string, max = MAX_OUTPUT) => (s.length > max ? `${s.slice(0, max)}\n… (cut: ${s.length - max} more characters)` : s);
