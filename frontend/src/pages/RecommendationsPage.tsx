import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCheck, RefreshCw, Sparkles } from 'lucide-react';
import { PageHeader } from '../components/layout/AppShell';
import { Alert, Button, Card, CardHeader, ConfirmDialog, EmptyState, ErrorState, Skeleton, useToast } from '../components/ui';
import { BlockCard, FixedCard } from '../components/plan/BlockCard';
import { EditBlockDialog, serverErrors } from '../components/plan/EditBlockDialog';
import { useAcceptBlocks, useApproveMoves, useDeletePlannedTask, useDropBlock, useGeneratePlan, usePlan } from '../api/hooks';
import { messageOf } from '../lib/api';
import { fmtDay, fmtRange } from '../lib/planner';
import { changesOf, sortBlocks } from '../lib/planView';
import type { PlanBlock } from '../lib/types';

export default function RecommendationsPage() {
  const toast = useToast(); const plan = usePlan(); const generate = useGeneratePlan(); const accept = useAcceptBlocks(); const approve = useApproveMoves(); const drop = useDropBlock(); const del = useDeletePlannedTask();
  const [editing, setEditing] = useState<PlanBlock | null>(null); const [deleting, setDeleting] = useState<PlanBlock | null>(null);
  const autoRan = useRef(false);
  // First visit with no plan yet: build one automatically so the page is never empty when there is work to plan.
  useEffect(() => { if (plan.data && !plan.data.hasPlan && !autoRan.current) { autoRan.current = true; generate.mutate(); } }, [plan.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const busy = generate.isPending || accept.isPending || approve.isPending || drop.isPending || del.isPending;
  const run = async (fn: () => Promise<unknown>, ok?: string) => { try { await fn(); if (ok) toast.success(ok); } catch (e) { toast.error(serverErrors(e).join(' ')); } };

  if (plan.isPending) return <div><PageHeader title="Recommendations" /><Skeleton className="h-64" /></div>;
  if (plan.isError) return <div><PageHeader title="Recommendations" /><Card><ErrorState message={messageOf(plan.error)} onRetry={() => plan.refetch()} /></Card></div>;
  const v = plan.data; const proposals = sortBlocks(v.proposals); const changes = changesOf(v.moves); const accepted = sortBlocks(v.accepted);
  const nothing = !proposals.length && !changes.length && !accepted.length && !v.fixed.length;

  return (
    <div>
      <PageHeader title="Recommendations" subtitle="Proposed time slots for your tasks. Nothing is final until you accept it."
        actions={<>
          <Button onClick={() => run(() => accept.mutateAsync({ all: true }), 'All proposals accepted')} disabled={!proposals.length || busy} loading={accept.isPending}><CheckCheck className="h-4 w-4" aria-hidden="true" /> Accept all</Button>
          <Button variant="secondary" onClick={() => run(() => generate.mutateAsync(), 'Plan updated')} loading={generate.isPending}><RefreshCw className="h-4 w-4" aria-hidden="true" /> Replan</Button>
        </>} />

      {v.rankingSource === 'fallback' && <Alert tone="warning" className="mb-4">{v.warning ?? 'The ranking service could not be reached, so tasks were ordered by priority and deadline only.'}</Alert>}
      {v.stale && v.hasPlan && <Alert tone="info" className="mb-4">Your tasks or availability changed after this plan was made. Press Replan to refresh the proposals.</Alert>}
      {v.conflicts.length > 0 && <Alert tone="warning" className="mb-4">Some fixed tasks overlap. The higher-priority one keeps the slot; the other is flagged for your decision.</Alert>}

      {changes.length > 0 && (
        <Card className="mb-5 border-amber"><CardHeader title="Changes to accepted blocks" action={<Button size="sm" onClick={() => run(() => approve.mutateAsync({ all: true }), 'Changes approved')} loading={approve.isPending} disabled={busy}>Approve all changes</Button>} />
          <p className="px-5 pt-1 text-sm text-muted">Accepted blocks only move when you approve it. Here is what would change.</p>
          <ul className="divide-y divide-line px-5 pb-4 pt-2 text-sm" aria-label="Before and after">
            {changes.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2" data-testid="change-row">
                <span className="font-medium">{c.title}</span>
                <span className="tabular-nums text-muted line-through">{fmtDay(c.from.start.slice(0, 10))}, {fmtRange(c.from.start, c.from.end)}</span>
                <ArrowRight className="h-4 w-4 text-muted" aria-label="becomes" />
                <span className="tabular-nums font-medium">{fmtDay(c.to.start.slice(0, 10))}, {fmtRange(c.to.start, c.to.end)}</span>
                <Button size="sm" variant="secondary" className="ml-auto" disabled={busy} onClick={() => run(() => approve.mutateAsync({ blockIds: [c.id] }), 'Change approved')}>Approve</Button>
              </li>
            ))}
          </ul></Card>
      )}

      {nothing ? (
        generate.isPending ? <Skeleton className="h-48" /> : <Card><EmptyState icon={Sparkles} title="Nothing to plan yet" message="Add a task with a duration, then come back for suggested time slots." action={<Link to="/tasks" className="text-sm font-medium underline">Go to My Tasks</Link>} /></Card>
      ) : (
        <>
          {proposals.length > 0 ? (
            <section aria-label="Proposed time slots">
              <h2 className="mb-2 text-lg font-semibold">Proposed <span className="text-sm font-normal text-muted">({proposals.length})</span></h2>
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {proposals.map((b) => (
                  <BlockCard key={b.id} block={b} busy={busy} onEdit={() => setEditing(b)} onDelete={() => setDeleting(b)}
                    onAccept={() => run(() => accept.mutateAsync({ blockIds: [b.id] }))} onDrop={() => run(() => drop.mutateAsync(b.id), 'Dropped. Proposed again in another slot if one fits.')} />
                ))}
              </ul>
            </section>
          ) : <Alert tone="success" className="mb-4">No proposals waiting. Accepted blocks are on your <Link to="/planner" className="font-medium underline">planner</Link>.</Alert>}

          {v.unscheduled.length > 0 && (
            <Alert tone="warning" className="mt-5">
              <div><p className="font-medium">Could not fit {v.unscheduled.length} task{v.unscheduled.length > 1 ? 's' : ''}:</p>
                <ul className="mt-1 list-disc pl-4">{v.unscheduled.map((u) => <li key={u.taskId}>{u.title ?? u.taskName ?? 'Task'}{u.message || u.reason ? `: ${u.message ?? u.reason}` : ''}</li>)}</ul></div>
            </Alert>
          )}

          {(accepted.length > 0 || v.fixed.length > 0) && (
            <section className="mt-7" aria-label="Already scheduled">
              <h2 className="mb-2 text-lg font-semibold">Scheduled <span className="text-sm font-normal text-muted">(accepted and fixed)</span></h2>
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {sortBlocks([...v.fixed.map((f) => ({ ...f, row: 'fixed' as const })), ...accepted.map((a) => ({ ...a, row: 'block' as const }))]).map((x) => (
                  x.row === 'fixed'
                    ? <FixedCard key={`f-${x.taskId}-${x.start}`} title={x.title} start={x.start} end={x.end} conflict={x.tag === 'conflict'} />
                    : <BlockCard key={x.id} block={x} busy={busy} onEdit={() => setEditing(x)} onDelete={() => setDeleting(x)} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <EditBlockDialog block={editing} onClose={() => setEditing(null)} onDone={(w) => toast.success(w.length ? `Time updated. ${w.join(' ')}` : 'Time updated')} />
      <ConfirmDialog open={!!deleting} title="Delete this task?" message={<>“{deleting?.title}” and everything planned for it will be removed.</>} confirmLabel="Delete task" loading={del.isPending}
        onCancel={() => setDeleting(null)} onConfirm={async () => { const t = deleting; if (!t) return; await run(() => del.mutateAsync(t.taskId), 'Task deleted'); setDeleting(null); }} />
    </div>
  );
}
