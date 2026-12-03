// Pure task-form logic (no React): schema, conversion to the API shape, and the fixed-task overlap warning.
import { z } from 'zod';
import type { Task, TaskInput } from './types';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const ROUTINE_DAYS: { value: number; label: string }[] = [{ value: 1, label: 'Mon' }, { value: 2, label: 'Tue' }, { value: 3, label: 'Wed' }, { value: 4, label: 'Thu' }, { value: 5, label: 'Fri' }, { value: 6, label: 'Sat' }, { value: 7, label: 'Sun' }];

export const taskFormSchema = z.object({
  taskName: z.string().trim().min(1, 'Task name is required').max(200, 'Task name must be at most 200 characters'),
  description: z.string().max(2000, 'Description must be at most 2000 characters'),
  kind: z.enum(['fixed', 'flexible']),
  importance: z.enum(['Critical', 'High', 'Medium', 'Low']),
  categoryId: z.number().int().min(1).max(38).nullable(),
  estimatedDurationMinutes: z.number({ invalid_type_error: 'Enter the duration', required_error: 'Enter the duration' }).int('Use whole minutes').min(1, 'Duration must be greater than zero').max(10080, 'Must be at most 7 days'),
  status: z.enum(['Pending', 'In Progress', 'Completed', 'Cancelled']),
  // fixed
  fixedDate: z.string(), fixedStart: z.string(),
  // flexible
  startDate: z.string(), dueDate: z.string(),
  preferredStart: z.string(), preferredEnd: z.string(),
  isSplittable: z.boolean(), minimumSessionMinutes: z.number().int('Use whole minutes').min(1, 'Must be greater than zero').nullable(),
  strictDeadline: z.boolean(),
  routine: z.enum(['none', 'daily', 'weekly']), routineDays: z.array(z.number().int().min(1).max(7)),
  prepareForTaskId: z.string(),
  prerequisiteIds: z.array(z.string()).optional(),
}).superRefine((v, ctx) => {
  const bad = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (v.kind === 'fixed') {
    if (!v.fixedDate) bad('fixedDate', 'Choose the date');
    if (!v.fixedStart) bad('fixedStart', 'Choose the start time (24 h, e.g. 14:30)'); else if (!HHMM.test(v.fixedStart)) bad('fixedStart', 'Use 24 h time, e.g. 14:30');
    if (v.estimatedDurationMinutes > 1440) bad('estimatedDurationMinutes', 'A fixed task cannot be longer than 24 hours');
    return;
  }
  if (v.startDate && v.dueDate && v.dueDate < v.startDate) bad('dueDate', 'The end date cannot be before the start date');
  if (v.strictDeadline && !v.dueDate) bad('dueDate', 'A strict deadline needs an end date');
  if ((v.preferredStart === '') !== (v.preferredEnd === '')) bad(v.preferredStart === '' ? 'preferredStart' : 'preferredEnd', 'Set both ends of the preferred time, or neither');
  else if (v.preferredStart && v.preferredEnd <= v.preferredStart) bad('preferredEnd', 'Must be after the preferred start');
  if (v.routine === 'weekly' && v.routineDays.length === 0) bad('routineDays', 'Pick at least one day');
  if (v.isSplittable && v.routine === 'none') {
    if (v.minimumSessionMinutes === null) bad('minimumSessionMinutes', 'Required for splittable tasks');
    else if (v.minimumSessionMinutes > v.estimatedDurationMinutes) bad('minimumSessionMinutes', 'Cannot exceed the duration');
  }
});
export type TaskFormValues = z.infer<typeof taskFormSchema>;

export const FORM_DEFAULTS: TaskFormValues = {
  taskName: '', description: '', kind: 'flexible', importance: 'Medium', categoryId: null, estimatedDurationMinutes: 60, status: 'Pending',
  fixedDate: '', fixedStart: '', startDate: '', dueDate: '', preferredStart: '', preferredEnd: '', isSplittable: false, minimumSessionMinutes: null,
  strictDeadline: false, routine: 'none', routineDays: [], prepareForTaskId: '', prerequisiteIds: [],
};

export const fromTask = (t: Task): TaskFormValues => ({
  taskName: t.taskName, description: t.description ?? '', kind: t.isFixedTime || t.kind === 'fixed' ? 'fixed' : 'flexible', importance: t.importance, categoryId: t.categoryId ?? null,
  estimatedDurationMinutes: t.estimatedDurationMinutes, status: t.status, fixedDate: t.fixedTime?.startAt.slice(0, 10) ?? '', fixedStart: t.fixedTime?.startAt.slice(11, 16) ?? '',
  startDate: t.startDate ?? '', dueDate: t.dueDate ?? '', preferredStart: t.preferredStart?.slice(0, 5) ?? '', preferredEnd: t.preferredEnd?.slice(0, 5) ?? '',
  isSplittable: t.isSplittable, minimumSessionMinutes: t.minimumSessionMinutes, strictDeadline: t.strictDeadline, routine: t.routine, routineDays: t.routineDays ?? [],
  prepareForTaskId: t.prepareForTaskId ?? '', prerequisiteIds: [],
});

/** Wall-clock end of a fixed task (pure arithmetic, no time zone can move it). */
export function fixedEnd(date: string, start: string, minutes: number): { date: string; time: string } | null {
  if (!date || !start || !Number.isFinite(minutes)) return null;
  const [y, m, d] = date.split('-').map(Number); const [h, mi] = start.split(':').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d, h, mi + minutes)); const p2 = (n: number) => String(n).padStart(2, '0');
  return { date: `${t.getUTCFullYear()}-${p2(t.getUTCMonth() + 1)}-${p2(t.getUTCDate())}`, time: `${p2(t.getUTCHours())}:${p2(t.getUTCMinutes())}` };
}

/** `wasFixed`: editing a fixed task and switching it to flexible sends fixedTime:null so the server releases the slot. */
export function toTaskInput(v: TaskFormValues, wasFixed = false): TaskInput {
  const common = { taskName: v.taskName.trim(), description: v.description.trim() || null, importance: v.importance, categoryId: v.categoryId, estimatedDurationMinutes: v.estimatedDurationMinutes, status: v.status };
  if (v.kind === 'fixed') {
    return { ...common, kind: 'fixed', startDate: null, dueDate: null, isSplittable: false, minimumSessionMinutes: null, preferredTime: 'Anytime', preferredStart: null, preferredEnd: null, strictDeadline: false,
      routine: 'none', routineDays: [], prepareForTaskId: null, fixedTime: { startAt: `${v.fixedDate}T${v.fixedStart}`, durationMinutes: v.estimatedDurationMinutes } };
  }
  const routine = v.routine !== 'none';
  const base: TaskInput = { ...common, kind: 'flexible', startDate: v.startDate || null, dueDate: v.dueDate || null, isSplittable: routine ? false : v.isSplittable,
    minimumSessionMinutes: !routine && v.isSplittable ? v.minimumSessionMinutes : null, preferredTime: 'Anytime', preferredStart: v.preferredStart || null, preferredEnd: v.preferredEnd || null,
    strictDeadline: v.strictDeadline, routine: v.routine, routineDays: v.routine === 'weekly' ? [...v.routineDays].sort((a, b) => a - b) : [], prepareForTaskId: v.prepareForTaskId || null };
  return wasFixed ? { ...base, fixedTime: null } : base;
}

/** Fixed tasks that overlap the one being entered (shown as a warning before saving; the higher priority keeps the slot). */
export function fixedOverlaps(date: string, start: string, minutes: number, others: Pick<Task, 'id' | 'taskName' | 'fixedTime' | 'importance' | 'status'>[], selfId?: string): { title: string; theyWin: boolean; priority: string }[] {
  const end = fixedEnd(date, start, minutes); if (!end) return [];
  const s = `${date}T${start}`; const e = `${end.date}T${end.time}`;
  return others.filter((o) => o.id !== selfId && o.fixedTime && ['Pending', 'In Progress'].includes(o.status) && o.fixedTime.startAt < e && o.fixedTime.endAt > s)
    .map((o) => ({ title: o.taskName, priority: o.importance, theyWin: false }));
}
const RANK: Record<string, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 };
/** Who keeps the slot: the higher priority; on a tie the one that already exists. */
export const keepsSlot = (mine: string, theirs: string): 'mine' | 'theirs' => (RANK[mine] < RANK[theirs] ? 'mine' : 'theirs');
