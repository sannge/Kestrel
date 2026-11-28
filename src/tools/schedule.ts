// Reminders and scheduled tasks. A reminder only tells the user something later. A task runs Kestrel on its own,
// so it asks first, and when it runs nobody is there: any step that needs a yes is refused (see Session.unattended).
import { z } from 'zod';
import { ask, block, safe } from '../safety/index.ts';
import { parseWhen } from '../core/jobs.ts';
import { defineTool, type ToolCtx } from './tool.ts';

const when = z.string().min(10).max(40).describe('Local time like 2026-11-29T09:00');
const every = z.enum(['day', 'weekday', 'week']).optional();
const jobs = (ctx: ToolCtx) => { if (!ctx.jobs) throw new Error('Reminders are not available here.'); return ctx.jobs; };
const readable = (at: string) => { try { return parseWhen(at).toLocaleString(); } catch { return at; } };

export const remindMe = defineTool({
  name: 'remind_me', effect: 'write', description: 'Remind the user of something at a time, once or every day, weekday or week. Shows in Kestrel and as a desktop notification.',
  schema: z.object({ text: z.string().min(2).max(300), at: when, every }),
  check: () => safe(),
  async run({ text, at, every: e }, ctx) { return `Set ${jobs(ctx).describe(jobs(ctx).add('remind', text, at, e))}.`; },
});

export const scheduleTask = defineTool({
  name: 'schedule_task', effect: 'write',
  description: 'Have Kestrel do a task on its own at a time (once, or every day, weekday or week), such as a morning brief. Asks the user first. When it runs, steps that need a yes will not run.',
  schema: z.object({ task: z.string().min(5).max(2000), at: when, every }),
  check: ({ task, at, every: e }, ctx) => !ctx.jobs ? block('Scheduled tasks are not available here.') : ask(`${e ? `Every ${e} from` : 'At'} ${readable(at)}, Kestrel will do this on its own: "${task}". Steps that need your yes won't run then.`),
  async run({ task, at, every: e }, ctx) { return `Scheduled ${jobs(ctx).describe(jobs(ctx).add('task', task, at, e))}.`; },
});

export const listSchedule = defineTool({
  name: 'list_schedule', effect: 'read', description: "List the user's reminders and scheduled tasks.",
  schema: z.object({}),
  check: () => safe(),
  async run(_, ctx) { const l = jobs(ctx).list; return l.length ? l.map((j) => jobs(ctx).describe(j)).join('\n') : 'Nothing is scheduled.'; },
});

export const cancelSchedule = defineTool({
  name: 'cancel_schedule', effect: 'write', description: 'Cancel a reminder or scheduled task by its id (from list_schedule).',
  schema: z.object({ id: z.string().regex(/^[a-f0-9]{8}$/) }),
  check: () => safe(),
  async run({ id }, ctx) { const j = jobs(ctx).cancel(id); return j ? `Cancelled ${jobs(ctx).describe(j)}.` : `There is nothing scheduled with id ${id}.`; },
});
