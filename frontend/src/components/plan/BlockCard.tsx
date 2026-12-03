import { useState } from 'react';
import { Lock, MoreHorizontal, Repeat, Trash2 } from 'lucide-react';
import { Badge, Button } from '../ui';
import { cn } from '../../lib/cn';
import { fmtDay, fmtRange } from '../../lib/planner';
import { PRIORITY_TONE, TAG_LABEL, TAG_TONE, partLabel } from '../../lib/planView';
import type { PlanBlock } from '../../lib/types';

/** One small proposal card: status tag, priority tag, task name, date, time range, one-line reason, Accept / Edit / Drop. */
export function BlockCard({ block, busy, onAccept, onEdit, onDrop, onDelete }: {
  block: PlanBlock; busy?: boolean; onAccept?: () => void; onEdit: () => void; onDrop?: () => void; onDelete: () => void;
}) {
  const [menu, setMenu] = useState(false); const part = partLabel(block); const accepted = block.status === 'accepted';
  return (
    <li data-testid="plan-card" data-changed={block.changed || undefined} className={cn('card relative flex flex-col gap-2 p-3.5', block.changed && 'ring-2 ring-amber', accepted && 'bg-olive-soft/30')}>
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone={TAG_TONE[block.tag]}>{TAG_LABEL[block.tag]}</Badge>
        <Badge tone={PRIORITY_TONE[block.priority]}>{block.priority}</Badge>
        {block.routine && <span title="Routine" className="text-muted"><Repeat className="h-3.5 w-3.5" aria-label="Routine" /></span>}
        {block.changed && <span className="text-[11px] font-semibold text-amber-ink">Updated</span>}
        <div className="relative ml-auto">
          <button type="button" aria-label={`More actions for ${block.title}`} aria-expanded={menu} onClick={() => setMenu((m) => !m)} className="rounded p-1 text-muted hover:bg-surface-2"><MoreHorizontal className="h-4 w-4" /></button>
          {menu && (
            <div role="menu" className="absolute right-0 z-20 mt-1 w-40 rounded-lg border border-line bg-surface p-1 shadow-pop">
              <button type="button" role="menuitem" className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm text-terracotta-ink hover:bg-terracotta-soft" onClick={() => { setMenu(false); onDelete(); }}><Trash2 className="h-4 w-4" aria-hidden="true" />Delete task</button>
            </div>
          )}
        </div>
      </div>
      <h3 className="font-serif text-base font-semibold leading-snug">{block.title}{part && <span className="ml-1.5 font-sans text-xs font-medium text-muted">{part}</span>}</h3>
      <p className="text-sm tabular-nums">{fmtDay(block.start.slice(0, 10))} · {fmtRange(block.start, block.end)}</p>
      {block.reason && <p className="line-clamp-2 text-xs text-muted" title={block.reason}>{block.reason}</p>}
      <div className="mt-auto flex gap-1.5 pt-1">
        {onAccept && <Button size="sm" onClick={onAccept} disabled={busy}>Accept</Button>}
        <Button size="sm" variant="secondary" onClick={onEdit} disabled={busy}>Edit</Button>
        {onDrop && <Button size="sm" variant="ghost" onClick={onDrop} disabled={busy} title="Not this slot: the task is proposed again elsewhere">Drop</Button>}
      </div>
    </li>
  );
}

export function FixedCard({ title, start, end, conflict }: { title: string; start: string; end: string; conflict: boolean }) {
  return (
    <li className={cn('card flex flex-col gap-1.5 p-3.5', conflict && 'border-terracotta')}>
      <div className="flex items-center gap-1.5"><Badge tone={conflict ? 'terracotta' : 'neutral'}><Lock className="mr-1 h-3 w-3" aria-hidden="true" />{conflict ? 'Conflict, your decision' : 'Fixed'}</Badge></div>
      <h3 className="font-serif text-base font-semibold leading-snug">{title}</h3>
      <p className="text-sm tabular-nums">{fmtDay(start.slice(0, 10))} · {fmtRange(start, end)}</p>
    </li>
  );
}
