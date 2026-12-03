import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Lock, Repeat } from 'lucide-react';
import { Alert, Button, Checkbox, DurationInput, FormField, Input, Modal, Select, Textarea, useToast } from '../components/ui';
import { useAddDependency, useCreateTask, useTasks, useUpdateTask } from '../api/hooks';
import { useAuth } from '../auth/AuthContext';
import { formatDate, formatTime } from '../lib/format';
import { fieldErrorsOf, messageOf } from '../lib/api';
import { PROFESSION_DEFAULT_CATEGORY, categoriesByDomain } from '../lib/categories';
import { FORM_DEFAULTS, ROUTINE_DAYS, fixedEnd, fixedOverlaps, fromTask, keepsSlot, taskFormSchema, toTaskInput, type TaskFormValues } from '../lib/taskForm';
import { IMPORTANCE, TASK_STATUS, type Task } from '../lib/types';

// Re-exported so existing imports keep working.
export { taskFormSchema, toTaskInput, fixedEnd };

const Options = ({ values }: { values: readonly string[] }) => <>{values.map((o) => <option key={o} value={o}>{o}</option>)}</>;
const GROUPS = categoriesByDomain();

export function TaskFormModal({ open, task, onClose }: { open: boolean; task: Task | null; onClose: () => void }) {
  const create = useCreateTask(); const update = useUpdateTask(); const addDep = useAddDependency(); const toast = useToast(); const { user } = useAuth();
  const openTasks = useTasks({ status: ['Pending', 'In Progress'], sortBy: 'taskName', sortOrder: 'asc', page: 1, pageSize: 100 });
  const [formError, setFormError] = useState<string | null>(null);
  const { register, control, handleSubmit, watch, reset, setError, setValue, formState: { errors, isSubmitting } } = useForm<TaskFormValues>({ resolver: zodResolver(taskFormSchema), defaultValues: FORM_DEFAULTS });
  const [kind, splittable, routine, strict, duration, fixedDate, fixedStart, importance, routineDays, dueDate] = watch(['kind', 'isSplittable', 'routine', 'strictDeadline', 'estimatedDurationMinutes', 'fixedDate', 'fixedStart', 'importance', 'routineDays', 'dueDate']);
  const picked = watch('prerequisiteIds') ?? []; const [wantsPrereqs, setWantsPrereqs] = useState(false);
  const fixed = kind === 'fixed'; const end = fixed ? fixedEnd(fixedDate, fixedStart, duration) : null;
  const items = openTasks.data?.items ?? [];
  const overlaps = useMemo(() => (fixed ? fixedOverlaps(fixedDate, fixedStart, duration, items, task?.id) : []), [fixed, fixedDate, fixedStart, duration, items, task?.id]);
  useEffect(() => {
    if (!open) return;
    const profCat = user?.profession ? PROFESSION_DEFAULT_CATEGORY[user.profession] ?? null : null;
    reset(task ? fromTask(task) : { ...FORM_DEFAULTS, categoryId: profCat }); setFormError(null); setWantsPrereqs(false);
  }, [open, task, reset, user?.profession]);

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    const input = toTaskInput(values, !!task?.isFixedTime);
    try {
      let warning: string | null = null;
      if (task) await update.mutateAsync({ id: task.id, patch: input });
      else {
        const created = await create.mutateAsync(input);
        warning = created.conflicts?.length ? created.conflicts.map((c) => c.message).join(' ') : null;
        const failed: string[] = [];
        if (wantsPrereqs) for (const pid of values.prerequisiteIds ?? []) { try { await addDep.mutateAsync({ taskId: created.id, dependsOnTaskId: pid }); } catch (e) { failed.push(messageOf(e)); } }
        if (failed.length) toast.error(`Task created, but a prerequisite could not be added: ${failed[0]}`);
      }
      toast.success(task ? 'Task updated' : 'Task created');
      if (warning) toast.error(warning);
      onClose();
    } catch (e) {
      const fields = fieldErrorsOf(e); let handled = false;
      for (const [f, message] of Object.entries(fields)) if (f in FORM_DEFAULTS || f.startsWith('fixedTime')) { setError((f.startsWith('fixedTime') ? 'fixedStart' : f) as keyof TaskFormValues, { message }); handled = true; }
      if (!handled) setFormError(messageOf(e));
    }
  });
  const examChoices = items.filter((t) => t.id !== task?.id);

  return (
    <Modal open={open} onClose={onClose} title={task ? 'Edit Task' : 'Add Task'} wide
      footer={<><Button variant="secondary" onClick={onClose} disabled={isSubmitting}>Cancel</Button><Button type="submit" form="task-form" loading={isSubmitting}>{task ? 'Save Changes' : 'Create Task'}</Button></>}>
      <form id="task-form" onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-2" aria-label={task ? 'Edit task' : 'Add task'}>
        {formError && <div className="sm:col-span-2"><Alert tone="error">{formError}</Alert></div>}
        <FormField className="sm:col-span-2" label="Task Name" htmlFor="taskName" error={errors.taskName?.message}><Input id="taskName" invalid={!!errors.taskName} maxLength={200} {...register('taskName')} /></FormField>
        <FormField className="sm:col-span-2" label="Description (optional)" htmlFor="description" error={errors.description?.message}><Textarea id="description" invalid={!!errors.description} {...register('description')} /></FormField>

        <fieldset className="space-y-2 rounded-lg bg-surface-2 p-3 sm:col-span-2">
          <legend className="px-1 text-sm font-semibold">Type of task</legend>
          <Controller control={control} name="kind" render={({ field }) => (
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Task type">
              <label className={`flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-sm ${field.value === 'flexible' ? 'border-olive bg-surface' : 'border-line'}`}><input type="radio" name="kind" checked={field.value === 'flexible'} onChange={() => field.onChange('flexible')} className="mt-1" /><span><b>Flexible task</b><br /><span className="text-xs text-muted">WorkToDo finds the best time slots for it.</span></span></label>
              <label className={`flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-sm ${field.value === 'fixed' ? 'border-terracotta bg-surface' : 'border-line'}`}><input type="radio" name="kind" checked={field.value === 'fixed'} onChange={() => field.onChange('fixed')} className="mt-1" /><span><b className="inline-flex items-center gap-1"><Lock className="h-3.5 w-3.5" aria-hidden="true" />Fixed task</b><br /><span className="text-xs text-muted">Exact date and time. Locked: never moved.</span></span></label>
            </div>)} />
        </fieldset>

        <FormField label="Priority" htmlFor="importance" error={errors.importance?.message}><Select id="importance" {...register('importance')}><Options values={IMPORTANCE} /></Select></FormField>
        <FormField label="Category" htmlFor="categoryId" error={errors.categoryId?.message}>
          <Controller control={control} name="categoryId" render={({ field }) => (
            <Select id="categoryId" value={field.value ?? ''} onChange={(e) => field.onChange(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Choose a category</option>
              {GROUPS.map((g) => <optgroup key={g.domain} label={g.label}>{g.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>)}
            </Select>)} />
        </FormField>

        {fixed ? (<>
          <FormField label="Date" htmlFor="fixedDate" error={errors.fixedDate?.message}><Input id="fixedDate" type="date" invalid={!!errors.fixedDate} {...register('fixedDate')} /></FormField>
          <FormField label="Start time (24 h)" htmlFor="fixedStart" error={errors.fixedStart?.message}><Input id="fixedStart" type="time" lang="en-GB" step={300} invalid={!!errors.fixedStart} {...register('fixedStart')} /></FormField>
          <FormField className="sm:col-span-2" label="Duration" htmlFor="estimatedDurationMinutes" error={errors.estimatedDurationMinutes?.message}>
            <Controller control={control} name="estimatedDurationMinutes" render={({ field }) => <DurationInput id="estimatedDurationMinutes" value={Number.isFinite(field.value) ? field.value : null} onChange={(v) => field.onChange(v ?? Number.NaN)} invalid={!!errors.estimatedDurationMinutes} />} />
          </FormField>
          {end && <p className="rounded-lg bg-olive-soft px-3 py-2 text-sm font-semibold text-olive-ink sm:col-span-2" data-testid="fixed-summary">{formatDate(fixedDate)} | {formatTime(`${fixedDate}T${fixedStart}`)} – {formatTime(`${end.date}T${end.time}`)}{end.date !== fixedDate ? ` (${formatDate(end.date)})` : ''}</p>}
          {overlaps.length > 0 && <div className="sm:col-span-2" data-testid="overlap-warning"><Alert tone="warning"><ul className="space-y-1">{overlaps.map((o) => <li key={o.title}>This overlaps “{o.title}” ({o.priority}). {keepsSlot(importance, o.priority) === 'mine' ? `Your task has the higher priority, so it keeps the slot and “${o.title}” is flagged: Conflict, your decision.` : `“${o.title}” has the same or higher priority, so it keeps the slot and this task is flagged: Conflict, your decision.`}</li>)}</ul></Alert></div>}
        </>) : (<>
          <FormField label="Start date" htmlFor="startDate" error={errors.startDate?.message} hint="Not planned before this date."><Input id="startDate" type="date" hasHint {...register('startDate')} /></FormField>
          <FormField label="End date" htmlFor="dueDate" error={errors.dueDate?.message} hint="The task should be done by this date."><Input id="dueDate" type="date" hasHint invalid={!!errors.dueDate} {...register('dueDate')} /></FormField>
          <FormField className="sm:col-span-2" label="Total time needed" htmlFor="estimatedDurationMinutes" error={errors.estimatedDurationMinutes?.message}>
            <Controller control={control} name="estimatedDurationMinutes" render={({ field }) => <DurationInput id="estimatedDurationMinutes" value={Number.isFinite(field.value) ? field.value : null} onChange={(v) => field.onChange(v ?? Number.NaN)} invalid={!!errors.estimatedDurationMinutes} />} />
          </FormField>
          <FormField label="Preferred time from (24 h)" htmlFor="preferredStart" error={errors.preferredStart?.message} hint="Optional and soft: used when it fits, never forced."><Input id="preferredStart" type="time" lang="en-GB" step={900} hasHint invalid={!!errors.preferredStart} {...register('preferredStart')} /></FormField>
          <FormField label="Preferred time to (24 h)" htmlFor="preferredEnd" error={errors.preferredEnd?.message}><Input id="preferredEnd" type="time" lang="en-GB" step={900} invalid={!!errors.preferredEnd} {...register('preferredEnd')} /></FormField>
          <div className="space-y-3 rounded-lg bg-surface-2 p-3 sm:col-span-2">
            <Checkbox id="strictDeadline" label="Strict deadline (must be finished by the end date; otherwise it is a soft target)" {...register('strictDeadline')} />
            {strict && !dueDate && <p className="text-xs text-terracotta-ink">Choose an end date for a strict deadline.</p>}
            {routine === 'none' && <Checkbox id="isSplittable" label="This task can be split into several sessions" {...register('isSplittable')} />}
            {routine === 'none' && splittable && <FormField label="Minimum session" htmlFor="minimumSessionMinutes" error={errors.minimumSessionMinutes?.message} hint="The shortest useful session.">
              <Controller control={control} name="minimumSessionMinutes" render={({ field }) => <DurationInput id="minimumSessionMinutes" value={field.value} onChange={field.onChange} invalid={!!errors.minimumSessionMinutes} presets={false} />} />
            </FormField>}
          </div>
          <fieldset className="space-y-2 rounded-lg bg-surface-2 p-3 sm:col-span-2">
            <legend className="inline-flex items-center gap-1 px-1 text-sm font-semibold"><Repeat className="h-3.5 w-3.5" aria-hidden="true" />Routine</legend>
            <p className="text-xs text-muted">Routine tasks are soft: a task with a higher score can take their slot.</p>
            <Select id="routine" aria-label="Repeat" {...register('routine')}><option value="none">Does not repeat</option><option value="daily">Every day</option><option value="weekly">On chosen days of the week</option></Select>
            {routine === 'weekly' && (
              <div role="group" aria-label="Days of the week" className="flex flex-wrap gap-2">
                {ROUTINE_DAYS.map((d) => { const on = routineDays.includes(d.value); return <button key={d.value} type="button" aria-pressed={on} onClick={() => setValue('routineDays', on ? routineDays.filter((x) => x !== d.value) : [...routineDays, d.value], { shouldValidate: true })} className={`min-h-9 rounded-full border px-3 text-xs ${on ? 'border-olive bg-olive-soft font-semibold text-olive-ink' : 'border-line hover:bg-surface'}`}>{d.label}</button>; })}
              </div>)}
            {errors.routineDays?.message && <p role="alert" className="text-xs text-terracotta-ink">{errors.routineDays.message}</p>}
          </fieldset>
          <FormField className="sm:col-span-2" label="Prepare for (optional)" htmlFor="prepareForTaskId" hint="Pick an exam or event task: study sessions will finish before it."><Select id="prepareForTaskId" hasHint {...register('prepareForTaskId')}><option value="">Not preparing for anything</option>{examChoices.map((t) => <option key={t.id} value={t.id}>{t.taskName}{t.fixedTime ? ` (${formatDate(t.fixedTime.startAt.slice(0, 10))})` : t.dueDate ? ` (due ${formatDate(t.dueDate)})` : ''}</option>)}</Select></FormField>
        </>)}

        {!task && <fieldset className="space-y-2 rounded-lg bg-surface-2 p-3 sm:col-span-2">
          <legend className="px-1 text-sm font-semibold">Does this task depend on another task being completed first?</legend>
          <div className="flex flex-wrap gap-4 text-sm" role="radiogroup" aria-label="Dependency">
            <label className="flex items-center gap-2"><input type="radio" name="hasPrereqs" checked={!wantsPrereqs} onChange={() => { setWantsPrereqs(false); setValue('prerequisiteIds', []); }} />No dependency</label>
            <label className="flex items-center gap-2"><input type="radio" name="hasPrereqs" checked={wantsPrereqs} onChange={() => setWantsPrereqs(true)} />Yes, this task has prerequisites</label>
          </div>
          {wantsPrereqs && (items.length ? (
            <ul className="max-h-40 space-y-1 overflow-y-auto text-sm" aria-label="Choose prerequisites">{items.map((t) => (
              <li key={t.id}><label className="flex items-center gap-2"><input type="checkbox" checked={picked.includes(t.id)} onChange={(e) => setValue('prerequisiteIds', e.target.checked ? [...picked, t.id] : picked.filter((x) => x !== t.id))} />{t.taskName}</label></li>))}</ul>
          ) : <p className="text-xs text-muted">{openTasks.isPending ? 'Loading your tasks…' : 'You have no open tasks to depend on yet.'}</p>)}
        </fieldset>}
        <FormField label="Status" htmlFor="status" error={errors.status?.message}><Select id="status" {...register('status')}><Options values={TASK_STATUS} /></Select></FormField>
      </form>
    </Modal>
  );
}
