import { useEffect, useState } from 'react';
import { Alert, Button, FormField, Input, Modal, Select } from '../ui';
import { ApiError, messageOf } from '../../lib/api';
import { usePostpone } from '../../api/hooks';
import { useToast } from '../ui';
import type { Task } from '../../lib/types';

const CHOICES = [1, 2, 3, 7, 14];
/** Push a task's earliest planning date forward. Past the deadline it asks for explicit confirmation. */
export function PostponeDialog({ task, onClose }: { task: Task | null; onClose: () => void }) {
  const postpone = usePostpone(); const toast = useToast();
  const [days, setDays] = useState(1); const [reason, setReason] = useState(''); const [ask, setAsk] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (task) { setDays(1); setReason(''); setAsk(null); setErr(null); } }, [task]);
  if (!task) return null;
  const go = async (confirm: boolean) => {
    setErr(null);
    try { await postpone.mutateAsync({ id: task.id, days, reason: reason.trim() || undefined, confirm }); toast.success(`Postponed by ${days} day${days > 1 ? 's' : ''}`); onClose(); }
    catch (e) { if (e instanceof ApiError && e.code === 'confirmation_required') setAsk(e.message); else setErr(messageOf(e)); }
  };
  return (
    <Modal open onClose={onClose} title={`Postpone: ${task.taskName}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => go(!!ask)} loading={postpone.isPending}>{ask ? 'Postpone anyway' : 'Postpone'}</Button></>}>
      <div className="space-y-4">
        {err && <Alert tone="error">{err}</Alert>}
        {ask && <Alert tone="warning">{ask}</Alert>}
        <FormField label="Postpone by" htmlFor="pp-days"><Select id="pp-days" value={days} onChange={(e) => { setDays(Number(e.target.value)); setAsk(null); }}>{CHOICES.map((d) => <option key={d} value={d}>{d} day{d > 1 ? 's' : ''}</option>)}</Select></FormField>
        <FormField label="Reason (optional)" htmlFor="pp-reason"><Input id="pp-reason" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} /></FormField>
      </div>
    </Modal>
  );
}
