import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../test/utils';
import { registerSchema } from './RegisterPage';
import { sessionSchema } from './SessionsPage';
import { TaskFormModal } from './TaskFormModal';
import { FORM_DEFAULTS, fixedEnd, fixedOverlaps, fromTask, keepsSlot, taskFormSchema, toTaskInput, type TaskFormValues } from '../lib/taskForm';
import type { Task } from '../lib/types';

const BASE: TaskFormValues = { ...FORM_DEFAULTS, taskName: 'Write report', importance: 'High', estimatedDurationMinutes: 60 };
const messages = (r: { success: boolean; error?: { issues: { path: (string | number)[]; message: string }[] } }) => (r.success ? [] : r.error!.issues.map((i) => `${i.path.join('.')}: ${i.message}`));

describe('task form rules mirror the backend', () => {
  it('required name, duration bounds, end >= start, splittable minimum session', () => {
    expect(taskFormSchema.safeParse(BASE).success).toBe(true);
    expect(messages(taskFormSchema.safeParse({ ...BASE, taskName: '  ' }))).toContain('taskName: Task name is required');
    expect(messages(taskFormSchema.safeParse({ ...BASE, estimatedDurationMinutes: 0 }))[0]).toMatch(/estimatedDurationMinutes/);
    expect(messages(taskFormSchema.safeParse({ ...BASE, startDate: '2026-12-05', dueDate: '2026-12-01' }))).toContain('dueDate: The end date cannot be before the start date');
    expect(messages(taskFormSchema.safeParse({ ...BASE, isSplittable: true }))).toContain('minimumSessionMinutes: Required for splittable tasks');
    expect(messages(taskFormSchema.safeParse({ ...BASE, isSplittable: true, minimumSessionMinutes: 90 }))).toContain('minimumSessionMinutes: Cannot exceed the duration');
    expect(taskFormSchema.safeParse({ ...BASE, isSplittable: true, minimumSessionMinutes: 30 }).success).toBe(true);
  });
  it('strict deadline needs an end date; preferred time needs both ends, in order', () => {
    expect(messages(taskFormSchema.safeParse({ ...BASE, strictDeadline: true }))).toContain('dueDate: A strict deadline needs an end date');
    expect(taskFormSchema.safeParse({ ...BASE, strictDeadline: true, dueDate: '2026-12-10' }).success).toBe(true);
    expect(messages(taskFormSchema.safeParse({ ...BASE, preferredStart: '08:00' }))[0]).toMatch(/preferredEnd: Set both ends/);
    expect(messages(taskFormSchema.safeParse({ ...BASE, preferredStart: '10:00', preferredEnd: '08:00' }))).toContain('preferredEnd: Must be after the preferred start');
    expect(taskFormSchema.safeParse({ ...BASE, preferredStart: '08:00', preferredEnd: '10:00' }).success).toBe(true);
  });
  it('weekly routine needs at least one day; a routine ignores the split rule', () => {
    expect(messages(taskFormSchema.safeParse({ ...BASE, routine: 'weekly' }))).toContain('routineDays: Pick at least one day');
    expect(taskFormSchema.safeParse({ ...BASE, routine: 'weekly', routineDays: [1, 3, 5] }).success).toBe(true);
    expect(taskFormSchema.safeParse({ ...BASE, routine: 'daily', isSplittable: true }).success).toBe(true);
  });
  it('fixed task: date and 24 h start time are required; flexible fields are not', () => {
    const FIXED = { ...BASE, kind: 'fixed' as const, fixedDate: '2026-11-26', fixedStart: '13:00', estimatedDurationMinutes: 120 };
    expect(taskFormSchema.safeParse(FIXED).success).toBe(true);
    expect(messages(taskFormSchema.safeParse({ ...FIXED, fixedDate: '' }))).toContain('fixedDate: Choose the date');
    expect(messages(taskFormSchema.safeParse({ ...FIXED, fixedStart: '' }))[0]).toMatch(/fixedStart: Choose the start time/);
    expect(messages(taskFormSchema.safeParse({ ...FIXED, fixedStart: '1:00 PM' }))[0]).toMatch(/24 h/);
  });
  it('the end of a fixed task is start + duration (across midnight too)', () => {
    expect(fixedEnd('2026-11-26', '13:00', 120)).toEqual({ date: '2026-11-26', time: '15:00' });
    expect(fixedEnd('2026-11-26', '23:30', 60)).toEqual({ date: '2026-11-27', time: '00:30' });
    expect(fixedEnd('', '13:00', 60)).toBeNull();
  });
});

describe('toTaskInput', () => {
  it('flexible: blanks become null, no fixedTime, no form-only fields, no goal/consequence/complexity', () => {
    const out = toTaskInput({ ...BASE, description: '  ', minimumSessionMinutes: 20, preferredStart: '08:00', preferredEnd: '10:00', categoryId: 4 }) as unknown as Record<string, unknown>;
    expect(out).toMatchObject({ kind: 'flexible', description: null, startDate: null, dueDate: null, minimumSessionMinutes: null, preferredStart: '08:00', preferredEnd: '10:00', categoryId: 4, importance: 'High', routine: 'none', routineDays: [], prepareForTaskId: null });
    for (const k of ['fixedTime', 'fixedDate', 'fixedStart', 'prerequisiteIds', 'complexity', 'goalContribution', 'consequenceOfDelay']) expect(k in out).toBe(false);
  });
  it('splittable keeps its minimum session; weekly routine sorts its days and is never split', () => {
    expect(toTaskInput({ ...BASE, isSplittable: true, minimumSessionMinutes: 20 })).toMatchObject({ isSplittable: true, minimumSessionMinutes: 20 });
    expect(toTaskInput({ ...BASE, routine: 'weekly', routineDays: [5, 1, 3], isSplittable: true, minimumSessionMinutes: 20 })).toMatchObject({ routine: 'weekly', routineDays: [1, 3, 5], isSplittable: false, minimumSessionMinutes: null });
  });
  it('fixed: sends fixedTime and neutral flexible fields; switching a fixed task to flexible sends fixedTime:null', () => {
    const out = toTaskInput({ ...BASE, kind: 'fixed', fixedDate: '2026-11-26', fixedStart: '13:00', estimatedDurationMinutes: 120, dueDate: '2026-12-01', routine: 'daily' }) as unknown as Record<string, unknown>;
    expect(out.fixedTime).toEqual({ startAt: '2026-11-26T13:00', durationMinutes: 120 });
    expect(out).toMatchObject({ kind: 'fixed', dueDate: null, routine: 'none', strictDeadline: false, isSplittable: false });
    expect((toTaskInput(BASE, true) as unknown as Record<string, unknown>).fixedTime).toBeNull();
    expect('fixedTime' in (toTaskInput(BASE) as unknown as Record<string, unknown>)).toBe(false);
  });
  it('fromTask round-trips what toTaskInput sends', () => {
    const t = { id: 'a', taskName: 'X', description: null, startDate: '2026-12-01', dueDate: '2026-12-09', importance: 'Low', estimatedDurationMinutes: 90, minimumSessionMinutes: 30, isSplittable: true, kind: 'flexible', categoryId: 2,
      preferredStart: '08:00:00', preferredEnd: '10:00:00', strictDeadline: true, routine: 'none', routineDays: [], prepareForTaskId: null, status: 'Pending', fixedTime: null, isFixedTime: false } as unknown as Task;
    const v = fromTask(t);
    expect(v).toMatchObject({ preferredStart: '08:00', preferredEnd: '10:00', strictDeadline: true, kind: 'flexible', categoryId: 2 });
    expect(toTaskInput(v)).toMatchObject({ dueDate: '2026-12-09', strictDeadline: true, minimumSessionMinutes: 30, isSplittable: true });
  });
});

describe('overlap warning for fixed tasks (shown before saving)', () => {
  const doctor = { id: 'd', taskName: 'Doctor', importance: 'High', status: 'Pending', fixedTime: { appointmentId: 'a', startAt: '2026-12-04T13:00', endAt: '2026-12-04T15:00', durationMinutes: 120 } } as unknown as Task;
  it('finds overlapping fixed tasks, ignores touching ones, finished ones and itself', () => {
    expect(fixedOverlaps('2026-12-04', '14:00', 60, [doctor]).map((o) => o.title)).toEqual(['Doctor']);
    expect(fixedOverlaps('2026-12-04', '15:00', 60, [doctor])).toEqual([]);
    expect(fixedOverlaps('2026-12-04', '14:00', 60, [{ ...doctor, status: 'Completed' }])).toEqual([]);
    expect(fixedOverlaps('2026-12-04', '14:00', 60, [doctor], 'd')).toEqual([]);
    expect(fixedOverlaps('', '14:00', 60, [doctor])).toEqual([]);
  });
  it('the higher priority keeps the slot; on a tie the existing task does', () => {
    expect(keepsSlot('Critical', 'High')).toBe('mine'); expect(keepsSlot('High', 'High')).toBe('theirs'); expect(keepsSlot('Low', 'Medium')).toBe('theirs');
  });
});

describe('other form schemas', () => {
  it('session schema: longest slot cannot exceed available time', () => {
    const ok = { sessionDateTime: '2026-11-16T10:00', availableTimeMinutes: 120, longestFreeSlotMinutes: 90, energyLevel: 'High', focusLevel: 'Medium', currentTimePeriod: 'Morning' };
    expect(sessionSchema.safeParse(ok).success).toBe(true);
    expect(messages(sessionSchema.safeParse({ ...ok, longestFreeSlotMinutes: 121 }))).toContain('longestFreeSlotMinutes: Cannot exceed the available time');
    expect(sessionSchema.safeParse({ ...ok, availableTimeMinutes: 0 }).success).toBe(false);
  });
  it('register schema: policy, matching passwords and a profession', () => {
    const ok = { fullName: 'A B', email: 'a@b.co', password: 'Password123', confirmPassword: 'Password123', profession: 'student' };
    expect(registerSchema.safeParse(ok).success).toBe(true);
    expect(messages(registerSchema.safeParse({ ...ok, confirmPassword: 'x' }))).toContain('confirmPassword: Passwords do not match');
    expect(registerSchema.safeParse({ ...ok, password: 'allletters', confirmPassword: 'allletters' }).success).toBe(false);
    expect(registerSchema.safeParse({ ...ok, email: 'nope' }).success).toBe(false);
    expect(messages(registerSchema.safeParse({ ...ok, profession: undefined }))[0]).toMatch(/profession/);
    expect(registerSchema.safeParse({ ...ok, profession: 'astronaut' }).success).toBe(false);
  });
});

const create = vi.fn(); const update = vi.fn();
vi.mock('../api/hooks', () => ({
  useCreateTask: () => ({ mutateAsync: create }), useUpdateTask: () => ({ mutateAsync: update }), useAddDependency: () => ({ mutateAsync: vi.fn() }),
  useTasks: () => ({ isPending: false, data: { items: [] } }),
}));
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ user: { profession: 'student' } }) }));

describe('TaskFormModal', () => {
  beforeEach(() => { create.mockReset(); update.mockReset(); });
  it('shows validation errors and does not submit an empty form', async () => {
    renderWithProviders(<TaskFormModal open task={null} onClose={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: 'Create Task' }));
    expect(await screen.findByText('Task name is required')).toBeInTheDocument(); expect(create).not.toHaveBeenCalled();
  });
  it('preselects a category from the profession and groups the 38 categories by domain', () => {
    renderWithProviders(<TaskFormModal open task={null} onClose={() => {}} />);
    const select = screen.getByLabelText('Category') as HTMLSelectElement;
    expect(select.value).toBe('1'); expect(select.querySelectorAll('option').length).toBe(39); expect(select.querySelectorAll('optgroup').length).toBe(12);
  });
  it('fixed tasks ask for a date and a 24 h time; the routine toggle reveals weekday chips', async () => {
    renderWithProviders(<TaskFormModal open task={null} onClose={() => {}} />);
    expect(screen.queryByLabelText('Start time (24 h)')).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText('Repeat'), 'weekly');
    expect(screen.getByRole('group', { name: 'Days of the week' })).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Task type', { selector: '[role=radiogroup]' }).querySelectorAll('input')[1]);
    expect(screen.getByLabelText('Start time (24 h)')).toBeInTheDocument(); expect(screen.queryByLabelText('Repeat')).toBeNull();
  });
  it('submits the exact API payload for a valid flexible task', async () => {
    create.mockResolvedValue({}); const onClose = vi.fn();
    renderWithProviders(<TaskFormModal open task={null} onClose={onClose} />);
    await userEvent.type(screen.getByLabelText('Task Name'), '  Write report  '); await userEvent.selectOptions(screen.getByLabelText('Priority'), 'Critical'); await userEvent.type(screen.getByLabelText('End date'), '2026-12-01');
    await userEvent.click(screen.getByRole('button', { name: 'Create Task' }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create.mock.calls[0][0]).toMatchObject({ taskName: 'Write report', description: null, dueDate: '2026-12-01', importance: 'Critical', categoryId: 1, estimatedDurationMinutes: 60, kind: 'flexible', routine: 'none', strictDeadline: false });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
  it('converts hours and minutes to total minutes and validates', async () => {
    create.mockResolvedValue({});
    renderWithProviders(<TaskFormModal open task={null} onClose={vi.fn()} />);
    const m = screen.getAllByLabelText('Minutes')[0];
    await userEvent.clear(m); await userEvent.type(m, '75');
    expect(screen.getByText('Minutes must be between 0 and 59')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Task Name'), 'Plan');
    await userEvent.click(screen.getByRole('button', { name: '2 hours' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create Task' }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create.mock.calls[0][0].estimatedDurationMinutes).toBe(120);
  });
});
