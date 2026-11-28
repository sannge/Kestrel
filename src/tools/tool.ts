// What a tool is: a schema the model must satisfy, the effect it has, a safety check, and the work itself.
import type { z } from 'zod';
import type { Effect, Taint, Verdict } from '../safety/index.ts';
import type { Memory } from '../memory/store.ts';
import type { Jobs } from '../core/jobs.ts';
import type { Helper } from '../screen/helper.ts';

export interface ToolCtx {
  home: string; cwd: string; win: boolean; readOnly: string[]; own: string | null;
  memory: Memory; taint: Taint; signal: AbortSignal; backups?: string; jobs?: Jobs; screen?: Helper;
}
export interface Tool<S extends z.ZodObject = z.ZodObject> {
  name: string; description: string; schema: S; effect: Effect;
  /** The user sees the step happen on their screen as it runs (clicks, typing), so outside text alone doesn't make it ask. */
  watched?: boolean;
  check(args: z.infer<S>, ctx: ToolCtx): Verdict | Promise<Verdict>;
  run(args: z.infer<S>, ctx: ToolCtx): Promise<string | ToolOut>;
}
/** A picture a tool hands the brain to look at (a screenshot, a photo), as base64. */
export interface Picture { mime: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'; data: string }
export interface ToolOut { text: string; pictures?: Picture[] }
/** Kept under the model's 5 MB per picture once base64 makes it a third bigger. */
export const MAX_PICTURE = 3_700_000;
const head = (b: Buffer, from: number, to: number) => b.subarray(from, to).toString('latin1');
/** The picture type from its first bytes, never from the file name. */
export const sniff = (b: Buffer): Picture['mime'] | null => (head(b, 0, 4) === '\x89PNG' ? 'image/png' : head(b, 0, 3) === '\xff\xd8\xff' ? 'image/jpeg'
  : head(b, 0, 4) === 'GIF8' ? 'image/gif' : head(b, 0, 4) === 'RIFF' && head(b, 8, 12) === 'WEBP' ? 'image/webp' : null);
export const defineTool = <S extends z.ZodObject>(t: Tool<S>): Tool => t as unknown as Tool;
export const MAX_OUTPUT = 30_000;
export const clip = (s: string, max = MAX_OUTPUT) => (s.length > max ? `${s.slice(0, max)}\n… (cut: ${s.length - max} more characters)` : s);
