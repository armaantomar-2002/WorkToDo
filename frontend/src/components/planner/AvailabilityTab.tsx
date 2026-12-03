import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { messageOf } from '../../lib/api';
import { useCreateUnavailable, usePreferences, useRemoveUnavailable, useUnavailablePeriods } from '../../api/hooks';
import { Alert, Button, Card, CardHeader, EmptyState, ErrorState, FormField, Input, Skeleton, useToast } from '../ui';
import { DEFAULT_TIME_ZONE, dateKeyInZone, safeZone } from '../../lib/clock';
import { fmtDay, fmtTime, minutesBetween } from '../../lib/planner';

/** Settings -> Availability: time you cannot work. The planner never schedules flexible work in these periods. */
export function AvailabilityTab() {
  const prefs = usePreferences();
  if (prefs.isPending) return <Skeleton className="h-40" />;
  if (prefs.isError) return <Card><ErrorState message={messageOf(prefs.error)} onRetry={() => prefs.refetch()} /></Card>;
  return <UnavailableCard timeZone={prefs.data.timeZone} />;
}

function UnavailableCard({ timeZone }: { timeZone: string }) {
  const toast = useToast(); const today = dateKeyInZone(new Date(), safeZone(timeZone || DEFAULT_TIME_ZONE));
  const list = useUnavailablePeriods(today); const create = useCreateUnavailable(); const remove = useRemoveUnavailable();
  const [label, setLabel] = useState(''); const [start, setStart] = useState(`${today}T09:00`); const [end, setEnd] = useState(`${today}T10:00`); const [err, setErr] = useState<string | null>(null);
  const add = async (ev: React.FormEvent) => {
    ev.preventDefault(); setErr(null);
    if (!start || !end || minutesBetween(start, end) <= 0) { setErr('The end must be after the start.'); return; }
    try { await create.mutateAsync({ label: label.trim() || undefined, startAt: start, endAt: end }); setLabel(''); toast.success('Unavailable period added'); } catch (e) { setErr(messageOf(e)); }
  };
  return (
    <Card><CardHeader title="Unavailable periods" />
      <div className="px-5 pb-5 pt-4">
        <p className="mb-3 text-sm text-muted">Time you cannot work (travel, exams, leave). Nothing will be scheduled then.</p>
        <form onSubmit={add} className="grid max-w-2xl gap-3 sm:grid-cols-[1fr_1fr_1fr_auto]" aria-label="Add unavailable period">
          <FormField label="Label" htmlFor="un-label"><Input id="un-label" value={label} maxLength={100} placeholder="Exam" onChange={(e) => setLabel(e.target.value)} /></FormField>
          <FormField label="From" htmlFor="un-start"><Input id="un-start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></FormField>
          <FormField label="To" htmlFor="un-end"><Input id="un-end" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} /></FormField>
          <div className="flex items-end"><Button type="submit" loading={create.isPending}>Add</Button></div>
        </form>
        {err && <Alert tone="error" className="mt-3">{err}</Alert>}
        <div className="mt-4">{list.isPending ? <Skeleton className="h-12" /> : list.isError ? <ErrorState message={messageOf(list.error)} onRetry={() => list.refetch()} /> : list.data.length === 0 ? <EmptyState title="No unavailable periods" message="Add one above when you know you will be away." /> : (
          <ul className="divide-y divide-line text-sm">{list.data.map((u) => (
            <li key={u.id} className="flex items-center gap-3 py-2"><span className="font-medium">{u.label ?? 'Unavailable'}</span><span className="text-muted">{fmtDay(u.startAt.slice(0, 10))} {fmtTime(u.startAt)} → {fmtDay(u.endAt.slice(0, 10))} {fmtTime(u.endAt)}</span>
              <button type="button" className="ml-auto rounded p-1.5 text-terracotta hover:bg-terracotta-soft" aria-label={`Remove ${u.label ?? 'unavailable period'}`} disabled={remove.isPending} onClick={async () => { try { await remove.mutateAsync(u.id); toast.success('Removed'); } catch (e) { toast.error(messageOf(e)); } }}><Trash2 className="h-4 w-4" /></button></li>))}</ul>)}</div>
      </div></Card>
  );
}
