// Server-state hooks (TanStack Query). Every mutation invalidates exactly the queries whose data it can change.
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import type {
  AuthSessionInfo, DashboardSummary, DependencyView, FocusTimer, TimerStartInput, FocusSession, FocusSessionInput, InsightsSessions, InsightsSummary, InsightsTasks, Page, Preferences,
  PlanCalendar, PlanView, Task, TaskFilters, TaskInput, TaskStatus, UnavailablePeriod, User,
} from '../lib/types';

const invalidate = (qc: QueryClient, ...roots: string[]) => Promise.all(roots.map((r) => qc.invalidateQueries({ queryKey: [r] })));
// The server regenerates the schedule DRAFT after any of these changes, so the schedule/calendar queries must be refetched too.
const taskChanged = (qc: QueryClient) => invalidate(qc, 'tasks', 'dashboard', 'insights', 'dependencies', 'plan', 'calendar');

export const useTasks = (filters: TaskFilters) => useQuery({
  queryKey: ['tasks', filters], placeholderData: keepPreviousData,
  queryFn: () => api.get<Page<Task>>('/tasks', { search: filters.search, status: filters.status, importance: filters.importance, sortBy: filters.sortBy, sortOrder: filters.sortOrder, page: filters.page, pageSize: filters.pageSize }),
});
export const useCreateTask = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (input: TaskInput) => api.post<{ task: Task }>('/tasks', input).then((r) => r.task), onSuccess: () => taskChanged(qc) }); };
export const useUpdateTask = () => { const qc = useQueryClient(); return useMutation({ mutationFn: ({ id, patch }: { id: string; patch: Partial<TaskInput> }) => api.patch<{ task: Task }>(`/tasks/${id}`, patch).then((r) => r.task), onSuccess: () => taskChanged(qc) }); };
export const useSetTaskStatus = () => { const qc = useQueryClient(); return useMutation({ mutationFn: ({ id, status }: { id: string; status: TaskStatus }) => api.patch<{ task: Task }>(`/tasks/${id}/status`, { status }).then((r) => r.task), onSuccess: () => taskChanged(qc) }); };
export const useDeleteTask = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (id: string) => api.del(`/tasks/${id}`), onSuccess: () => taskChanged(qc) }); };

export const useSessions = (page: number, pageSize = 10) => useQuery({ queryKey: ['sessions', page, pageSize], placeholderData: keepPreviousData, queryFn: () => api.get<Page<FocusSession>>('/sessions', { page, pageSize }) });
const sessionChanged = (qc: QueryClient) => invalidate(qc, 'sessions', 'dashboard', 'insights');
export const useCreateSession = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (i: FocusSessionInput) => api.post<{ session: FocusSession }>('/sessions', i).then((r) => r.session), onSuccess: () => sessionChanged(qc) }); };
export const useUpdateSession = () => { const qc = useQueryClient(); return useMutation({ mutationFn: ({ id, patch }: { id: string; patch: Partial<FocusSessionInput> }) => api.patch<{ session: FocusSession }>(`/sessions/${id}`, patch).then((r) => r.session), onSuccess: () => sessionChanged(qc) }); };
export const useDeleteSession = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (id: string) => api.del(`/sessions/${id}`), onSuccess: () => sessionChanged(qc) }); };

export const useDashboard = () => useQuery({ queryKey: ['dashboard'], queryFn: () => api.get<DashboardSummary>('/dashboard/summary') });
export const useInsightsSummary = (range: number) => useQuery({ queryKey: ['insights', 'summary', range], queryFn: () => api.get<InsightsSummary>('/insights/summary', { range }) });
export const useInsightsTasks = (range: number) => useQuery({ queryKey: ['insights', 'tasks', range], queryFn: () => api.get<InsightsTasks>('/insights/tasks', { range }) });
export const useInsightsSessions = (range: number) => useQuery({ queryKey: ['insights', 'sessions', range], queryFn: () => api.get<InsightsSessions>('/insights/sessions', { range }) });

export const usePreferences = (enabled = true) => useQuery({ queryKey: ['preferences'], enabled, queryFn: () => api.get<{ preferences: Preferences }>('/users/preferences').then((r) => r.preferences) });
export const useUpdatePreferences = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (p: Partial<Preferences>) => api.patch<{ preferences: Preferences }>('/users/preferences', p).then((r) => r.preferences), onSuccess: (prefs) => { qc.setQueryData(['preferences'], prefs); return invalidate(qc, 'dashboard', 'insights', 'schedule', 'calendar'); } }); };
export const useUpdateProfile = () => useMutation({ mutationFn: (p: { fullName?: string; email?: string; currentPassword?: string; profession?: string }) => api.patch<{ user: User }>('/users/me', p).then((r) => r.user) });
export const useChangePassword = () => useMutation({ mutationFn: (p: { currentPassword: string; newPassword: string }) => api.post<{ ok: true }>('/auth/change-password', p) });
export const useAuthSessions = () => useQuery({ queryKey: ['auth-sessions'], queryFn: () => api.get<{ sessions: AuthSessionInfo[] }>('/auth/sessions').then((r) => r.sessions) });
export const useRevokeAuthSession = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (id: string) => api.del<{ ok: true; revokedCurrent: boolean }>(`/auth/sessions/${id}`), onSuccess: () => invalidate(qc, 'auth-sessions') }); };
export const useRevokeOtherSessions = () => { const qc = useQueryClient(); return useMutation({ mutationFn: () => api.del<{ revoked: number }>('/auth/sessions'), onSuccess: () => invalidate(qc, 'auth-sessions') }); };

// ---- focus timer (server is the source of truth; the browser only renders)
const timerChanged = (qc: QueryClient) => invalidate(qc, 'timer', 'timer-history', 'dashboard', 'insights', 'tasks');
export const useActiveTimer = () => useQuery({
  queryKey: ['timer', 'active'], refetchOnWindowFocus: true, refetchOnReconnect: true,
  refetchInterval: (q) => (q.state.data ? 30_000 : false), // periodic resync while a timer exists
  queryFn: () => api.get<{ timer: FocusTimer | null }>('/focus-timers/active').then((r) => r.timer),
});
export const useStartTimer = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (i: TimerStartInput) => api.post<{ timer: FocusTimer }>('/focus-timers', i).then((r) => r.timer), onSuccess: (t) => { qc.setQueryData(['timer', 'active'], t); return timerChanged(qc); } }); };
export type TimerAction = 'pause' | 'resume' | 'finish' | 'cancel';
export const useTimerAction = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, completeTask }: { id: string; action: TimerAction; completeTask?: boolean }) =>
      api.post<{ timer: FocusTimer }>(`/focus-timers/${id}/${action}`, action === 'finish' ? { completeTask: !!completeTask } : {}).then((r) => r.timer),
    onSuccess: (t) => { qc.setQueryData(['timer', 'active'], t.status === 'running' || t.status === 'paused' ? t : null); return timerChanged(qc); },
    onError: () => invalidate(qc, 'timer'), // e.g. 409 because another tab already changed it: resync from the server
  });
};
export const useTimerHistory = (page: number) => useQuery({ queryKey: ['timer-history', page], placeholderData: keepPreviousData, queryFn: () => api.get<Page<FocusTimer>>('/focus-timers', { page, pageSize: 8 }) });

// ---- task dependencies
export const useDependencies = (taskId: string | null) => useQuery({ queryKey: ['dependencies', taskId], enabled: !!taskId, queryFn: () => api.get<DependencyView>(`/tasks/${taskId}/dependencies`) });
export const useAddDependency = () => { const qc = useQueryClient(); return useMutation({ mutationFn: ({ taskId, dependsOnTaskId }: { taskId: string; dependsOnTaskId: string }) => api.post<DependencyView>(`/tasks/${taskId}/dependencies`, { dependsOnTaskId }), onSuccess: () => taskChanged(qc) }); };
export const useRemoveDependency = () => { const qc = useQueryClient(); return useMutation({ mutationFn: ({ taskId, prerequisiteId }: { taskId: string; prerequisiteId: string }) => api.del<DependencyView>(`/tasks/${taskId}/dependencies/${prerequisiteId}`), onSuccess: () => taskChanged(qc) }); };

// ---------- Plan: proposals -> accepted blocks (the Recommendations page) and the calendar (the Planner page) ----------
const planChanged = (qc: QueryClient) => invalidate(qc, 'plan', 'calendar', 'dashboard');
export const usePlan = () => useQuery({ queryKey: ['plan'], queryFn: () => api.get<PlanView>('/plan') });
export const useGeneratePlan = () => { const qc = useQueryClient(); return useMutation({ mutationFn: () => api.post<PlanView>('/plan/generate', {}), onSuccess: (v) => { qc.setQueryData(['plan'], v); return invalidate(qc, 'calendar', 'dashboard'); } }); };
export const useAcceptBlocks = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (sel: { all?: boolean; blockIds?: string[] }) => api.post<PlanView>('/plan/accept', sel), onSuccess: (v) => { qc.setQueryData(['plan'], v); return invalidate(qc, 'calendar', 'dashboard'); } }); };
export const useApproveMoves = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (sel: { all?: boolean; blockIds?: string[] }) => api.post<PlanView>('/plan/approve-moves', sel), onSuccess: (v) => { qc.setQueryData(['plan'], v); return invalidate(qc, 'calendar', 'dashboard'); } }); };
export const useEditBlock = () => { const qc = useQueryClient(); return useMutation({ mutationFn: ({ id, startAt, endAt }: { id: string; startAt: string; endAt: string }) => api.post<PlanView>(`/plan/blocks/${id}/edit`, { startAt, endAt }), onSuccess: (v) => { qc.setQueryData(['plan'], v); return invalidate(qc, 'calendar', 'dashboard'); } }); };
export const useDropBlock = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (id: string) => api.post<PlanView>(`/plan/blocks/${id}/drop`, {}), onSuccess: (v) => { qc.setQueryData(['plan'], v); return invalidate(qc, 'calendar', 'dashboard'); } }); };
export const useDeletePlannedTask = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (taskId: string) => api.del<PlanView>(`/plan/tasks/${taskId}`), onSuccess: (v) => { if (v) qc.setQueryData(['plan'], v); return Promise.all([taskChanged(qc), planChanged(qc)]); } }); };
export const useCalendar = (from: string, to: string) => useQuery({ queryKey: ['calendar', from, to], placeholderData: keepPreviousData, queryFn: () => api.get<PlanCalendar>('/plan/calendar', { from, to }) });
export const useUnavailablePeriods = (from: string) => useQuery({ queryKey: ['calendar', 'unavailable', from], enabled: !!from, queryFn: () => api.get<{ periods: UnavailablePeriod[] }>('/unavailable-periods', { from }).then((r) => r.periods) });
export const useCreateUnavailable = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (i: { label?: string; startAt: string; endAt: string }) => api.post<{ period: UnavailablePeriod }>('/unavailable-periods', i).then((r) => r.period), onSuccess: () => planChanged(qc) }); };
export const useRemoveUnavailable = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (id: string) => api.del(`/unavailable-periods/${id}`), onSuccess: () => planChanged(qc) }); };

export interface PostponeResult { postponement: { id: string }; task: { id: string; dueDate: string | null; postponedUntil: string; postponeCount: number }; needsRecalculation: boolean; pastDeadline: boolean }
export const usePostpone = () => { const qc = useQueryClient(); return useMutation({ mutationFn: ({ id, ...body }: { id: string; days?: number; reason?: string; confirm?: boolean }) => api.post<PostponeResult>(`/tasks/${id}/postpone`, body), onSuccess: () => taskChanged(qc) }); };
