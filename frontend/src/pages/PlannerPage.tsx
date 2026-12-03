import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Lock, Repeat, Sparkles } from 'lucide-react';
import { PageHeader } from '../components/layout/AppShell';
import { Alert, Badge, Button, Card, ErrorState, Modal, PillTabs, Skeleton, useToast } from '../components/ui';
import { MonthGrid, TimeGrid } from '../components/planner/CalendarViews';
import { EditBlockDialog } from '../components/plan/EditBlockDialog';
import { useCalendar, useGeneratePlan, usePlan, usePreferences } from '../api/hooks';
import { messageOf } from '../lib/api';
import { DEFAULT_TIME_ZONE, dateKeyInZone, safeZone } from '../lib/clock';
import { fmtDay, fmtDuration, fmtRange, isDateKey, rangeFor, step, viewTitle, type View } from '../lib/planner';
import { TAG_LABEL, TAG_TONE, partLabel } from '../lib/planView';
import type { FixedBlock, PlanBlock } from '../lib/types';

const VIEWS: { value: View; label: string }[] = [{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }];

/** Calendar only: what is planned and when. Planning itself happens on the Recommendations page. */
export default function PlannerPage() {
  const toast = useToast(); const prefs = usePreferences(); const [params, setParams] = useSearchParams();
  const todayLocal = dateKeyInZone(new Date(), safeZone(prefs.data?.timeZone ?? DEFAULT_TIME_ZONE));
  const viewParam = params.get('view'); const view: View = viewParam === 'day' || viewParam === 'month' ? viewParam : 'week';
  const dateParam = params.get('date'); const anchor = dateParam && isDateKey(dateParam) ? dateParam : todayLocal;
  const go = (v: View, d: string) => setParams({ view: v, date: d }, { replace: true });
  const { from, to } = rangeFor(view, anchor);
  const cal = useCalendar(from, to); const plan = usePlan(); const generate = useGeneratePlan();
  const [block, setBlock] = useState<PlanBlock | null>(null); const [fixed, setFixed] = useState<FixedBlock | null>(null); const [editing, setEditing] = useState<PlanBlock | null>(null);
  const title = useMemo(() => viewTitle(view, anchor), [view, anchor]);
  const pending = (plan.data?.proposals.length ?? 0) + (plan.data?.moves.length ?? 0);
  const replan = async () => { try { await generate.mutateAsync(); toast.success('Plan updated'); } catch (e) { toast.error(messageOf(e)); } };

  return (
    <div>
      <PageHeader title="Planner" subtitle="Your calendar. Fixed tasks never move; dashed items are proposals waiting for your approval."
        actions={plan.data?.stale ? <Button onClick={replan} loading={generate.isPending}><Sparkles className="h-4 w-4" aria-hidden="true" /> Replan</Button> : undefined} />
      {plan.data?.stale && plan.data.hasPlan && <Alert tone="warning" className="mb-4">Your tasks changed since the last plan. Replan to bring the proposals up to date. Accepted blocks stay where they are.</Alert>}
      {pending > 0 && <Alert tone="info" className="mb-4">{pending} proposal{pending > 1 ? 's' : ''} waiting for you. <Link className="font-medium underline" to="/recommendations">Review them</Link></Alert>}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1">
          <Button variant="secondary" size="sm" aria-label="Previous" onClick={() => go(view, step(view, anchor, -1))}><ChevronLeft className="h-4 w-4" /></Button>
          <Button variant="secondary" size="sm" onClick={() => go(view, todayLocal)}>Today</Button>
          <Button variant="secondary" size="sm" aria-label="Next" onClick={() => go(view, step(view, anchor, 1))}><ChevronRight className="h-4 w-4" /></Button>
        </div>
        <h2 className="text-lg font-semibold" aria-live="polite">{title}</h2>
        <div className="ml-auto"><PillTabs<View> label="Calendar view" value={view} onChange={(v) => go(v, anchor)} items={VIEWS} /></div>
      </div>

      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label="Legend">
        <li className="flex items-center gap-1"><span className="h-3 w-3 rounded border border-olive bg-olive-soft" />Accepted</li>
        <li className="flex items-center gap-1"><span className="h-3 w-3 rounded border border-dashed border-dusty bg-dusty-soft" />Proposed (not approved)</li>
        <li className="flex items-center gap-1"><span className="h-3 w-3 rounded border border-dashed border-amber bg-amber-soft" />Move waiting for approval</li>
        <li className="flex items-center gap-1"><Lock className="h-3 w-3" aria-hidden="true" />Fixed</li>
        <li className="flex items-center gap-1"><Repeat className="h-3 w-3" aria-hidden="true" />Routine</li>
      </ul>

      {cal.isPending ? <Skeleton className="h-96" /> : cal.isError ? <Card><ErrorState message={messageOf(cal.error)} onRetry={() => cal.refetch()} /></Card> : view === 'month'
        ? <MonthGrid data={cal.data} anchor={anchor} onOpenDay={(d) => go('day', d)} />
        : <TimeGrid data={cal.data} view={view} anchor={anchor} onBlock={setBlock} onFixed={setFixed} onOpenDay={(d) => go('day', d)} />}

      <Modal open={!!block} onClose={() => setBlock(null)} title={block?.title ?? ''}
        footer={block && <><Button variant="secondary" onClick={() => setBlock(null)}>Close</Button><Button onClick={() => { setEditing(block); setBlock(null); }}>Move or edit time</Button></>}>
        {block && (
          <div className="space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-2"><Badge tone={TAG_TONE[block.tag]}>{TAG_LABEL[block.tag]}</Badge><Badge tone="neutral">{block.priority}</Badge>{block.routine && <Badge tone="neutral"><Repeat className="mr-1 h-3 w-3" aria-hidden="true" />Routine</Badge>}{partLabel(block) && <Badge tone="neutral">{partLabel(block)}</Badge>}</div>
            <p>{fmtDay(block.start.slice(0, 10))}, {fmtRange(block.start, block.end)} · {fmtDuration(block.minutes)}</p>
            {block.reason && <p className="text-muted">{block.reason}</p>}
            {block.status === 'accepted' && <p className="text-muted">Moving an accepted block is shown as before → after and needs your approval.</p>}
          </div>
        )}
      </Modal>
      <Modal open={!!fixed} onClose={() => setFixed(null)} title={fixed?.title ?? ''} footer={<Button variant="secondary" onClick={() => setFixed(null)}>Close</Button>}>
        {fixed && (
          <div className="space-y-2 text-sm">
            <div className="flex items-center gap-2"><Badge tone={fixed.tag === 'conflict' ? 'terracotta' : 'neutral'}><Lock className="mr-1 h-3 w-3" aria-hidden="true" />{fixed.tag === 'conflict' ? 'Conflict, your decision' : 'Fixed'}</Badge><Badge tone="neutral">{fixed.priority}</Badge></div>
            <p>{fmtDay(fixed.start.slice(0, 10))}, {fmtRange(fixed.start, fixed.end)} · {fmtDuration(fixed.minutes)}</p>
            <p className="text-muted">{fixed.tag === 'conflict' ? 'It overlaps a higher-priority fixed task. Change the time or priority of one of them in My Tasks.' : 'Fixed tasks are locked: they are never moved or planned around differently.'}</p>
          </div>
        )}
      </Modal>
      <EditBlockDialog block={editing} onClose={() => setEditing(null)} onDone={() => toast.success('Time updated')} />
    </div>
  );
}
