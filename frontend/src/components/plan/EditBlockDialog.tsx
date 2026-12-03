import { useEffect, useState } from 'react';
import { Alert, Button, FormField, Input, Modal } from '../ui';
import { ApiError, messageOf } from '../../lib/api';
import { fmtDay, fmtRange, minutesBetween, shiftWall } from '../../lib/planner';
import { useEditBlock } from '../../api/hooks';
import type { PlanBlock } from '../../lib/types';

const NUDGES = [{ label: '− 1 day', m: -1440 }, { label: '− 1 h', m: -60 }, { label: '− 15 min', m: -15 }, { label: '+ 15 min', m: 15 }, { label: '+ 1 h', m: 60 }, { label: '+ 1 day', m: 1440 }];
export const serverErrors = (e: unknown): string[] => (e instanceof ApiError && e.errors?.length ? e.errors.map((x) => x.message) : [messageOf(e)]);

/** Edit one block's time. The server validates it against fixed tasks, the task's window and deadline; its message is shown here. */
export function EditBlockDialog({ block, onClose, onDone }: { block: PlanBlock | null; onClose: () => void; onDone?: (warnings: string[]) => void }) {
  const edit = useEditBlock();
  const [start, setStart] = useState(''); const [end, setEnd] = useState(''); const [errors, setErrors] = useState<string[]>([]);
  useEffect(() => { if (block) { setStart(block.start); setEnd(block.end); setErrors([]); } }, [block]);
  if (!block) return null;
  const minutes = start && end ? minutesBetween(start, end) : 0;
  const nudge = (m: number) => { setStart(shiftWall(start, m)); setEnd(shiftWall(end, m)); setErrors([]); };
  const save = async () => {
    if (!start || !end || minutes <= 0) { setErrors(['The end must be after the start.']); return; }
    try { const v = await edit.mutateAsync({ id: block.id, startAt: start, endAt: end }); onDone?.(v.warnings ?? []); onClose(); }
    catch (e) { setErrors(serverErrors(e)); }
  };
  return (
    <Modal open onClose={onClose} title={`Edit: ${block.title}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={edit.isPending}>Save time</Button></>}>
      <div className="space-y-4">
        <p className="text-sm text-muted">Now {fmtDay(block.start.slice(0, 10))}, {fmtRange(block.start, block.end)}.{block.status === 'accepted' ? ' This block is accepted, so a change is shown as before → after and needs your approval.' : ' Other proposals are re-planned around your choice.'}</p>
        {errors.length > 0 && <Alert tone="error"><ul className="list-disc pl-4">{errors.map((m) => <li key={m}>{m}</li>)}</ul></Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Start" htmlFor="eb-start"><Input id="eb-start" type="datetime-local" value={start} onChange={(e) => { setStart(e.target.value); setErrors([]); }} /></FormField>
          <FormField label="End" htmlFor="eb-end"><Input id="eb-end" type="datetime-local" value={end} onChange={(e) => { setEnd(e.target.value); setErrors([]); }} /></FormField>
        </div>
        <div role="group" aria-label="Move the block" className="flex flex-wrap gap-2">{NUDGES.map((n) => <Button key={n.label} size="sm" variant="secondary" onClick={() => nudge(n.m)}>{n.label}</Button>)}</div>
      </div>
    </Modal>
  );
}
