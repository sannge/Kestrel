// Reminders and scheduled tasks (a morning brief is a daily task). Kept in jobs.json in Kestrel's data folder,
// which tools can't write, so only the schedule tools (and the user's yes for tasks) add to it.
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

export type Every = 'day' | 'weekday' | 'week';
export interface Job { id: string; kind: 'remind' | 'task'; text: string; at: string; every?: Every }
const LATE_TASK_MS = 6 * 3600_000;

/** "2026-11-29T09:00" (the user's own clock) or a full ISO time, as a Date; anything else is refused. */
export function parseWhen(s: string): Date {
  const d = new Date(/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(s) ? s : s.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) throw new Error(`"${s}" isn't a time I can read; use 2026-11-29T09:00.`);
  return d;
}

/** The next time after `from`, on the same clock time. */
export function nextAfter(at: Date, every: Every, from: Date): Date {
  const d = new Date(at);
  while (d <= from || (every === 'weekday' && (d.getDay() === 0 || d.getDay() === 6))) d.setDate(d.getDate() + (every === 'week' ? 7 : 1));
  return d;
}

export class Jobs {
  list: Job[] = [];
  readonly file: string;
  constructor(file: string) { this.file = file; try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (Array.isArray(j)) this.list = j; } catch { /* none yet */ } }
  #save() { const tmp = `${this.file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(this.list, null, 2), { mode: 0o600 }); fs.renameSync(tmp, this.file); }

  add(kind: Job['kind'], text: string, when: string, every?: Every, now = new Date()): Job {
    const at = parseWhen(when);
    if (at <= now && !every) throw new Error(`${at.toLocaleString()} has already passed.`);
    if (this.list.length >= 100) throw new Error('There are already 100 reminders and tasks; cancel some first.');
    const job: Job = { id: randomUUID().slice(0, 8), kind, text, at: (every ? nextAfter(at, every, new Date(now.getTime() - 1)) : at).toISOString(), ...(every ? { every } : {}) };
    this.list.push(job); this.#save();
    return job;
  }
  cancel(id: string): Job | undefined { const j = this.list.find((x) => x.id === id); if (j) { this.list = this.list.filter((x) => x !== j); this.#save(); } return j; }

  /** Takes the jobs that are due: one-offs leave the list, repeats move on. A task missed by hours is skipped, not run late. */
  due(now = new Date()): { job: Job; late: boolean }[] {
    const out: { job: Job; late: boolean }[] = [];
    let changed = false;
    for (const j of this.list) {
      const at = new Date(j.at);
      if (at > now) continue;
      changed = true;
      const late = now.getTime() - at.getTime() > 120_000;
      if (j.kind === 'remind' || now.getTime() - at.getTime() < LATE_TASK_MS) out.push({ job: { ...j }, late });
      j.at = j.every ? nextAfter(at, j.every, now).toISOString() : '';
    }
    if (changed) { this.list = this.list.filter((j) => j.at); this.#save(); }
    return out;
  }
  describe(j: Job): string { return `${j.id}: ${j.kind === 'task' ? 'task' : 'reminder'} "${j.text}" ${j.every ? `every ${j.every} from` : 'at'} ${new Date(j.at).toLocaleString()}`; }
}
