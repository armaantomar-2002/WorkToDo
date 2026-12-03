import { Link, useNavigate } from 'react-router-dom';
import { BarChart3, CalendarDays, CheckCircle2, ClipboardList, Clock, Flame, Gauge, Hourglass, Play, Sparkles, Timer, Zap } from 'lucide-react';
import { PageHeader } from '../components/layout/AppShell';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, ImportanceBadge, ProgressRing, Skeleton, StatCard, StatusBadge } from '../components/ui';
import { useDashboard } from '../api/hooks';
import { useAuth } from '../auth/AuthContext';
import { dueLabel, formatLongDate, formatMinutes, greeting, pct } from '../lib/format';
import { messageOf } from '../lib/api';
import { formatClock } from '../lib/timer';
import { fmtDuration, fmtTime } from '../lib/planner';
import type { DashboardSummary } from '../lib/types';

function PlanWidget({ p }: { p: NonNullable<DashboardSummary['plan']> }) {
  const status: [string, string] = p.pendingProposals > 0 ? ['amber', `${p.pendingProposals} proposal${p.pendingProposals > 1 ? 's' : ''} waiting`] : p.stale && p.hasPlan ? ['amber', 'Plan needs a refresh'] : p.hasPlan ? ['olive', 'Plan up to date'] : ['neutral', 'No plan yet'];
  const accepted = p.todaysBlocks.filter((b) => b.status === 'accepted');
  return (
    <section aria-label="Today's plan" className="mt-6">
      <Card><CardHeader title="Today's plan" action={<Link to="/planner" className="text-sm font-medium text-primary underline">Open planner</Link>} />
        <div className="grid gap-4 px-5 pb-4 pt-3 sm:grid-cols-3">
          <div><p className="text-xs text-muted">Status</p><p className="mt-1"><Badge tone={status[0] as 'olive' | 'amber' | 'neutral'}>{status[1]}</Badge></p></div>
          <div><p className="text-xs text-muted">Next session</p><p className="mt-1 text-sm font-medium">{p.nextBlock ? `${p.nextBlock.start.slice(0, 10) === p.today ? '' : `${p.nextBlock.start.slice(0, 10)} `}${fmtTime(p.nextBlock.start)} · ${p.nextBlock.title}` : '—'}</p></div>
          <div><p className="text-xs text-muted">Planned today</p><p className="mt-1 text-sm font-medium">{fmtDuration(p.plannedMinutesToday)}{p.fixedToday.length ? ` · ${p.fixedToday.length} fixed` : ''}</p></div>
        </div>
        {(accepted.length > 0 || p.fixedToday.length > 0) && (
          <ul className="divide-y divide-line px-5 pb-4 text-sm" aria-label="Today's schedule">
            {[...p.fixedToday.map((f) => ({ key: `f${f.taskId}${f.start}`, start: f.start, end: f.end, title: f.title, fixed: true })), ...accepted.map((b) => ({ key: b.id, start: b.start, end: b.end, title: b.title, fixed: false }))].sort((x, y) => (x.start < y.start ? -1 : 1)).map((x) => (
              <li key={x.key} className="flex items-center gap-3 py-2"><span className="w-28 shrink-0 tabular-nums text-muted">{fmtTime(x.start)} – {fmtTime(x.end)}</span><span className="truncate">{x.title}</span>{x.fixed && <Badge tone="neutral" className="ml-auto">Fixed</Badge>}</li>
            ))}
          </ul>
        )}
      </Card>
    </section>
  );
}

export default function DashboardPage() {
  const { user } = useAuth();
  const q = useDashboard();
  const navigate = useNavigate();
  const first = user?.fullName.split(' ')[0] ?? '';

  if (q.isPending) return <><PageHeader title="Dashboard" /><div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28" />)}</div><Skeleton className="mt-6 h-56" /></>;
  if (q.isError) return <><PageHeader title="Dashboard" /><Card><ErrorState message={messageOf(q.error)} onRetry={() => q.refetch()} /></Card></>;
  const d = q.data;
  const next = d.plan?.nextBlock ?? null;

  const startTask = () => {
    if (!next) return;
    navigate(`/sessions?task=${next.taskId}`); // the focus timer starts there; starting it marks the task In Progress
  };

  return (
    <>
      <PageHeader title="Dashboard" actions={<span className="inline-flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-sm"><CalendarDays className="h-4 w-4 text-muted" aria-hidden="true" />{formatLongDate(d.today)}</span>} />
      <section aria-label="Welcome"><h2 className="text-xl font-semibold">{greeting(new Date().getHours())}, {first} <span aria-hidden="true">👋</span></h2><p className="mt-1 text-sm text-muted">Here's your productivity overview for today.</p></section>

      <section aria-label="Statistics" className="mt-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard icon={ClipboardList} tone="dusty" value={d.stats.totalTasks} label="Total Tasks" />
        <StatCard icon={Hourglass} tone="terracotta" value={d.stats.pendingTasks} label="Pending" />
        <StatCard icon={CheckCircle2} tone="olive" value={d.stats.completedTasks} label="Completed" />
        <StatCard icon={BarChart3} tone="amber" value={pct(d.stats.completionPercentage)} label="Completion" />
      </section>

      {d.overdueCount > 0 && <p role="status" className="mt-4 rounded-lg bg-terracotta-soft px-4 py-2.5 text-sm text-terracotta-ink">You have {d.overdueCount} overdue {d.overdueCount === 1 ? 'task' : 'tasks'}. <Link to="/tasks?tab=pending" className="font-semibold underline">Review tasks</Link></p>}

      {d.activeTimer && (
        <Link to="/sessions" className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-olive-soft px-4 py-3 text-sm text-olive-ink hover:opacity-90" data-testid="active-timer-banner">
          <span className="flex items-center gap-2"><Timer className="h-4 w-4" aria-hidden="true" /><span><strong>{d.activeTimer.status === 'running' ? 'Focus timer running' : 'Focus timer paused'}</strong>{d.activeTimer.taskName ? ` — ${d.activeTimer.taskName}` : ''} · {formatClock(d.activeTimer.elapsedSeconds)} focused at last update</span></span>
          <span className="font-semibold underline">Open timer</span>
        </Link>)}

      {d.plan && <PlanWidget p={d.plan} />}

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Card aria-label="Up next">
          <CardHeader title="Up next" />
          <div className="px-5 pb-5 pt-3">
            {next ? (
              <div>
                <div className="flex flex-wrap items-center gap-3"><h3 className="font-serif text-xl font-semibold">{next.title}</h3><ImportanceBadge value={next.priority} /></div>
                <p className="mt-1 text-sm text-muted">{next.start.slice(0, 10) === d.today ? 'Today' : next.start.slice(0, 10)} · {fmtTime(next.start)} – {fmtTime(next.end)} · {formatMinutes(next.minutes)}</p>
                {next.reason && <p className="mt-3 text-sm">{next.reason}</p>}
                <Button className="mt-5" onClick={startTask}><Play className="h-4 w-4" aria-hidden="true" /> Start Task</Button>
              </div>
            ) : d.plan && d.plan.pendingProposals > 0 ? (
              <EmptyState icon={Sparkles} title="Proposals are waiting" message={`${d.plan.pendingProposals} suggested time slot${d.plan.pendingProposals > 1 ? 's' : ''} need your decision.`} action={<Link to="/recommendations"><Button>Review proposals</Button></Link>} />
            ) : <EmptyState icon={Sparkles} title="Nothing scheduled next" message="Accept the suggested time slots to see what to work on next." action={<Link to="/recommendations"><Button>See recommendations</Button></Link>} />}
          </div>
        </Card>

        <Card aria-label="Today's Focus">
          <CardHeader title="Today's Focus" />
          <div className="flex items-center gap-5 px-5 pb-5 pt-4">
            <ProgressRing value={d.todaysFocus.availableTimeMinutes ? 1 : 0} label={d.todaysFocus.availableTimeMinutes ? `${d.todaysFocus.availableTimeMinutes} minutes available` : 'No session planned today'}>
              {d.todaysFocus.availableTimeMinutes ? <><span className="font-serif text-2xl font-semibold leading-none">{d.todaysFocus.availableTimeMinutes} min</span><span className="text-xs text-muted">available</span></> : <span className="px-2 text-xs text-muted">No session today</span>}
            </ProgressRing>
            <ul className="space-y-2 text-sm">
              <li className="flex items-center gap-2"><Zap className="h-4 w-4 text-amber" aria-hidden="true" />Energy: {d.todaysFocus.energyLevel}</li>
              <li className="flex items-center gap-2"><Gauge className="h-4 w-4 text-olive" aria-hidden="true" />Focus: {d.todaysFocus.focusLevel}</li>
              <li className="flex items-center gap-2"><Clock className="h-4 w-4 text-olive" aria-hidden="true" />Period: {d.todaysFocus.currentTimePeriod}</li>
            </ul>
          </div>
          {d.todaysFocus.source === 'preferences' && <p className="border-t border-line px-5 py-3 text-xs text-muted">Showing your default preferences. <Link to="/sessions" className="font-semibold text-terracotta hover:underline">Plan a session</Link></p>}
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card><CardHeader title="Recent Tasks" />
          <ul className="divide-y divide-line px-5 pb-3 pt-2">{d.recentTasks.length === 0 ? <li className="py-6 text-center text-sm text-muted">No tasks yet</li> : d.recentTasks.map((t) => <li key={t.id} className="flex items-center justify-between gap-2 py-2.5 text-sm"><span className="truncate">{t.taskName}</span><StatusBadge value={t.status} /></li>)}</ul></Card>
        <Card><CardHeader title="Upcoming Deadlines" />
          <ul className="divide-y divide-line px-5 pb-3 pt-2">{d.upcomingDeadlines.length === 0 ? <li className="py-6 text-center text-sm text-muted">No upcoming deadlines</li> : d.upcomingDeadlines.map((t) => <li key={t.id} className="flex items-center justify-between gap-2 py-2.5 text-sm"><div className="min-w-0"><p className="truncate">{t.taskName}</p><p className="text-xs text-muted">{dueLabel(t.dueDate, d.today)}</p></div><ImportanceBadge value={t.importance} /></li>)}</ul></Card>
        <Card><CardHeader title="Productivity Summary" />
          <dl className="space-y-2.5 px-5 pb-5 pt-3 text-sm">
            {([[Flame, 'Completed today', d.productivity.completedToday], [CheckCircle2, 'Completed (7 days)', d.productivity.completedLast7Days], [Timer, 'Focused today', formatMinutes(Math.round(d.productivity.focusedMinutesToday))], [Timer, 'Focused (7 days)', formatMinutes(Math.round(d.productivity.focusedMinutesLast7Days))], [Clock, 'Timers finished (7 days)', d.productivity.finishedTimersLast7Days], [Hourglass, 'Planned availability (7 days)', formatMinutes(d.productivity.plannedMinutesLast7Days)], [Sparkles, 'Focus sessions logged (7 days)', d.productivity.focusSessionsLast7Days]] as const).map(([Icon, label, value]) => (
              <div key={label} className="flex items-center justify-between gap-2"><dt className="flex items-center gap-2 text-muted"><Icon className="h-4 w-4" aria-hidden="true" />{label}</dt><dd className="font-semibold">{value}</dd></div>
            ))}
          </dl></Card>
      </div>
    </>
  );
}
