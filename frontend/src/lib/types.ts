// API types. They mirror the backend's public (camelCase) contract exactly.
export type Importance = 'Critical' | 'High' | 'Medium' | 'Low';
export type GoalContribution = 'Essential' | 'High' | 'Medium' | 'Low' | 'No linked goal';
export type ConsequenceOfDelay = 'Major' | 'Significant' | 'Moderate' | 'Minor' | 'None';
export type Complexity = 'Simple' | 'Moderate' | 'Complex';
export type PreferredTime = 'Morning' | 'Afternoon' | 'Evening' | 'Night' | 'Anytime';
export type DependencyStatus = 'No dependency' | 'Ready' | 'Blocked';
export type TaskStatus = 'Pending' | 'In Progress' | 'Completed' | 'Cancelled';
export type TimePeriod = 'Morning' | 'Afternoon' | 'Evening' | 'Night';
export type Level = 'Low' | 'Medium' | 'High';
export type Theme = 'light' | 'dark';
export type NotificationPref = 'all' | 'important' | 'none';
export type TimerStatus = 'running' | 'paused' | 'finished' | 'cancelled';

export type Profession = 'student' | 'employee' | 'business' | 'freelancer' | 'other';
export interface User { id: string; fullName: string; email: string; isEmailVerified: boolean; profession: Profession | null; createdAt: string }
export interface Preferences { defaultEnergyLevel: Level; defaultFocusLevel: Level; preferredTimePeriod: TimePeriod; themePreference: Theme; notificationPreference: NotificationPref; timeZone: string; workDayStart: string; workDayEnd: string; workDays: number[]; breaksEnabled: boolean; breakMinutes: number; breakAfterMinutes: number; planningHorizonDays: number }
export interface AuthResult { user: User; accessToken: string; expiresIn: number }
export interface AuthSessionInfo { id: string; userAgent: string | null; rememberMe: boolean; lastUsedAt: string | null; expiresAt: string; current: boolean }

export interface Task {
  id: string; taskName: string; description: string | null; startDate: string | null; dueDate: string | null;
  importance: Importance; goalContribution: GoalContribution; consequenceOfDelay: ConsequenceOfDelay; complexity: Complexity;
  estimatedDurationMinutes: number; minimumSessionMinutes: number | null; isSplittable: boolean; preferredTime: PreferredTime;
  postponedUntil?: string | null; postponeCount?: number;
  /** Fixed-time task: the linked appointment holds the only copy of the date/time. Flexible tasks have isFixedTime=false and fixedTime=null. */
  appointmentId?: string | null; isFixedTime?: boolean; fixedTime?: { appointmentId: string; startAt: string; endAt: string; durationMinutes: number } | null;
  /** Fixed tasks are locked in time; flexible tasks are placed by the planner. */
  kind: 'fixed' | 'flexible'; categoryId: number | null; preferredStart: string | null; preferredEnd: string | null; strictDeadline: boolean;
  routine: Routine; routineDays: number[]; prepareForTaskId: string | null;
  /** Only on the create response of a fixed task: overlaps with other fixed tasks (shown as a warning). */
  conflicts?: { withTaskId: string; withTitle: string; winnerTaskId: string; message: string }[];
  dependencyStatus: DependencyStatus; status: TaskStatus; createdAt: string; updatedAt: string; completedAt: string | null;
}
export type Routine = 'none' | 'daily' | 'weekly';
/** dependencyStatus is derived by the server from real task dependencies and is not client-writable. */
/** `complexity` is no longer entered by users: the API defaults new tasks to 'Moderate' and keeps stored values on edit. */
export type TaskInput = Omit<Task, 'id' | 'createdAt' | 'updatedAt' | 'completedAt' | 'dependencyStatus' | 'complexity' | 'appointmentId' | 'isFixedTime' | 'fixedTime' | 'conflicts' | 'goalContribution' | 'consequenceOfDelay'> & { goalContribution?: GoalContribution; consequenceOfDelay?: ConsequenceOfDelay;
  /** Fixed-time task: exact start (YYYY-MM-DDTHH:mm) and duration. `null` on an edit turns a fixed task back into a flexible one. */
  fixedTime?: { startAt: string; durationMinutes: number } | null;
};
export interface Page<T> { items: T[]; page: number; pageSize: number; total: number; totalPages: number }
export interface TaskFilters { search?: string; status?: TaskStatus[]; importance?: Importance[]; sortBy?: string; sortOrder?: 'asc' | 'desc'; page?: number; pageSize?: number }

export interface FocusSession { id: string; sessionDateTime: string; availableTimeMinutes: number; longestFreeSlotMinutes: number; currentTimePeriod: TimePeriod; energyLevel: Level; focusLevel: Level; createdAt: string; updatedAt: string }
export type FocusSessionInput = Omit<FocusSession, 'id' | 'createdAt' | 'updatedAt'>;

export interface DashboardSummary {
  today: string; timeZone: string; plan?: PlanSummary | null;
  stats: { totalTasks: number; pendingTasks: number; completedTasks: number; completionPercentage: number };
  todaysFocus: { source: 'session' | 'preferences'; sessionId: string | null; sessionDateTime: string | null; availableTimeMinutes: number | null; energyLevel: Level; focusLevel: Level; currentTimePeriod: TimePeriod };
  recentTasks: Task[]; upcomingDeadlines: Task[]; overdueCount: number;
  activeTimer: FocusTimer | null;
  productivity: { focusedMinutesToday: number; focusedMinutesLast7Days: number; finishedTimersLast7Days: number; completedToday: number; completedLast7Days: number; focusSessionsLast7Days: number; plannedMinutesLast7Days: number };
}
export interface Dist { name: string; count: number }
export interface InsightsSummary { range: number; timeZone: string; totals: { totalTasks: number; completedTasks: number; pendingTasks: number; cancelledTasks: number; completionRate: number; avgFocusMinutes: number; totalFocusedMinutes: number; finishedTimers: number; avgPlannedMinutes: number; totalSessions: number }; inRange: { completed: number; created: number; sessions: number; plannedMinutes: number; focusedMinutes: number; finishedTimers: number } }
export interface InsightsTasks { range: number; byStatus: Dist[]; byImportance: Dist[]; completionTrend: { date: string; completed: number; created: number }[] }
export interface InsightsSessions { range: number; totalSessions: number; avgAvailableMinutes: number; avgLongestFreeSlotMinutes: number; trend: { date: string; sessions: number; plannedMinutes: number; focusedMinutes: number; timers: number }[]; byEnergy: Dist[]; byFocus: Dist[]; byPeriod: Dist[] }

export const IMPORTANCE: Importance[] = ['Critical', 'High', 'Medium', 'Low'];
export const GOAL_CONTRIBUTION: GoalContribution[] = ['Essential', 'High', 'Medium', 'Low', 'No linked goal'];
export const CONSEQUENCE: ConsequenceOfDelay[] = ['Major', 'Significant', 'Moderate', 'Minor', 'None'];
export const COMPLEXITY: Complexity[] = ['Simple', 'Moderate', 'Complex'];
export const PREFERRED_TIME: PreferredTime[] = ['Morning', 'Afternoon', 'Evening', 'Night', 'Anytime'];
export const TASK_STATUS: TaskStatus[] = ['Pending', 'In Progress', 'Completed', 'Cancelled'];
export const TIME_PERIOD: TimePeriod[] = ['Morning', 'Afternoon', 'Evening', 'Night'];
export const LEVEL: Level[] = ['Low', 'Medium', 'High'];

export interface FocusTimer {
  id: string; status: TimerStatus; taskId: string | null; taskName: string | null; focusSessionId: string | null;
  plannedDurationMinutes: number; plannedSeconds: number; startedAt: string; endedAt: string | null;
  elapsedSeconds: number; pausedSeconds: number; remainingSeconds: number; overtimeSeconds: number; isOvertime: boolean;
  pauses: { pausedAt: string; resumedAt: string | null }[]; serverNow: string;
}
export interface TimerStartInput { taskId?: string | null; plannedDurationMinutes?: number; focusSessionId?: string | null }
export interface DependencyItem { id: string; taskName: string; status: TaskStatus; dueDate: string | null; isBlocking: boolean }
export interface DependencyView { taskId: string; dependencyStatus: DependencyStatus; prerequisites: DependencyItem[]; dependents: { id: string; taskName: string; status: TaskStatus }[] }
// ---- Plan (proposals -> accepted blocks) ----
export type BlockTag = 'proposed' | 'moved' | 'edited' | 'accepted' | 'fixed' | 'conflict';
export interface PlanBlock {
  id: string; taskId: string; title: string; start: string; end: string; minutes: number; status: 'proposed' | 'accepted'; tag: BlockTag;
  partIndex: number; partCount: number; reason: string | null; changed: boolean; priority: Importance; routine: boolean; kind: 'flexible'; score: number | null;
  movedFrom: { start: string; end: string } | null;
}
export interface FixedBlock { taskId: string; title: string; start: string; end: string; minutes: number; status: 'fixed'; tag: 'fixed' | 'conflict'; priority: Importance; reason?: string }
export interface UnscheduledItem { taskId: string; title?: string; taskName?: string; minutes?: number; remainingMinutes?: number; code?: string; message?: string; reason?: string }
export interface PlanView {
  now: string; timeZone: string; hasPlan: boolean; stale: boolean; generatedAt: string | null; rankingSource: 'ml' | 'fallback' | null; engine: string | null; warning: string | null;
  proposals: PlanBlock[]; moves: PlanBlock[]; accepted: PlanBlock[]; fixed: FixedBlock[]; conflicts: unknown[]; unscheduled: UnscheduledItem[]; notes: string[];
  warnings?: string[];
}
export interface PlanCalendar { range: { from: string; to: string }; today: string; now: string; timeZone: string; blocks: PlanBlock[]; fixed: FixedBlock[]; unavailable: { id?: string; label?: string | null; start: string; end: string }[] }
export interface PlanSummary {
  today: string; now: string; hasPlan: boolean; stale: boolean; pendingProposals: number; todaysBlocks: PlanBlock[]; fixedToday: FixedBlock[]; nextBlock: PlanBlock | null; plannedMinutesToday: number;
}
export interface UnavailablePeriod { id: string; label: string | null; startAt: string; endAt: string }
