// Day / week (Mon-Sun) time grid and month grid for the Planner. Read-only presentation: edits happen in a dialog (PlannerPage).
import { useMemo } from 'react';
import { Lock, Repeat } from 'lucide-react';
import { cn } from '../../lib/cn';
import type { FixedBlock, PlanBlock, PlanCalendar } from '../../lib/types';
import { dateOf, daysIn, fmtDay, fmtTime, gridHours, layoutLanes, minutesOfDay, rangeFor, WEEKDAYS, type View } from '../../lib/planner';

const PX = 1; // pixels per minute (60 px per hour)
export interface GridCallbacks { onBlock: (b: PlanBlock) => void; onFixed: (f: FixedBlock) => void; onOpenDay: (date: string) => void }

type Item =
  | { key: string; kind: 'block'; start: string; end: string; block: PlanBlock }
  | { key: string; kind: 'fixed'; start: string; end: string; fixed: FixedBlock }
  | { key: string; kind: 'off'; start: string; end: string; label: string };
const clip = (date: string, s: string, e: string) => { const ds = `${date}T00:00`; const de = `${date}T23:59`; return { start: s < ds ? ds : s, end: e > de ? de : e }; };

export const blockLabel = (b: PlanBlock) => `${b.title}${b.partCount > 1 ? ` (${b.partIndex}/${b.partCount})` : ''}`;
/** Visual style per status; unapproved proposals are dashed. */
export function blockClass(b: PlanBlock): string {
  if (b.status === 'accepted') return 'border-olive bg-olive-soft text-olive-ink';
  if (b.tag === 'moved') return 'border-dashed border-amber bg-amber-soft text-amber-ink';
  return 'border-dashed border-dusty bg-dusty-soft text-dusty-ink';
}

export function TimeGrid({ data, view, anchor, onBlock, onFixed }: { data: PlanCalendar; view: Exclude<View, 'month'>; anchor: string } & GridCallbacks) {
  const { from, to } = rangeFor(view, anchor); const days = daysIn(from, to);
  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    for (const b of data.blocks) out.push({ key: b.id, kind: 'block', start: b.start, end: b.end, block: b });
    for (const f of data.fixed) out.push({ key: `fx-${f.taskId}-${f.start}`, kind: 'fixed', start: f.start, end: f.end, fixed: f });
    for (const [i, u] of data.unavailable.entries()) out.push({ key: u.id ?? `off-${i}`, kind: 'off', start: u.start, end: u.end, label: u.label ?? 'Unavailable' });
    return out;
  }, [data]);
  const { startHour, endHour } = gridHours({ start: '06:00', end: '23:00' }, items.filter((i) => days.includes(dateOf(i.start))));
  const startMin = startHour * 60; const height = (endHour - startHour) * 60 * PX;
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i);
  const nowDate = dateOf(data.now); const nowTop = (minutesOfDay(data.now) - startMin) * PX;

  return (
    <div className="overflow-x-auto rounded-card border border-line bg-surface" role="region" aria-label={`${view === 'day' ? 'Day' : 'Week'} calendar`}>
      <div className={cn('grid', view === 'week' ? 'min-w-[760px]' : 'min-w-[320px]')} style={{ gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))` }}>
        <div className="sticky top-0 z-10 border-b border-line bg-surface" />
        {days.map((d) => (
          <div key={d} className={cn('sticky top-0 z-10 border-b border-l border-line bg-surface px-2 py-2 text-center text-xs', d === data.today && 'bg-primary/5')}>
            <div className={cn('font-medium', d === data.today && 'text-primary')}>{fmtDay(d)}</div>
          </div>
        ))}
        <div className="relative" style={{ height }}>
          {hours.map((h) => <div key={h} className="absolute right-1 -translate-y-2 text-[10px] text-muted" style={{ top: (h - startHour) * 60 * PX }}>{h === 0 ? '12 AM' : h < 12 ? `${h} AM` : h === 12 ? '12 PM' : `${h - 12} PM`}</div>)}
        </div>
        {days.map((d) => {
          const here = items.filter((i) => dateOf(i.start) === d || (dateOf(i.start) < d && i.end > `${d}T00:00`));
          const placed = layoutLanes(here, (i) => { const c = clip(d, i.start, i.end); return { start: minutesOfDay(c.start), end: Math.max(minutesOfDay(c.end), minutesOfDay(c.start) + 15) }; });
          return (
            <div key={d} data-testid={`col-${d}`} className="relative border-l border-line" style={{ height }}>
              {hours.map((h) => <div key={h} className="absolute inset-x-0 border-t border-line/60" style={{ top: (h - startHour) * 60 * PX }} />)}
              {d === nowDate && nowTop >= 0 && nowTop <= height && <div className="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-terracotta" style={{ top: nowTop }} aria-label="Current time" />}
              {placed.map((p) => {
                const c = clip(d, p.item.start, p.item.end); const top = (p.start - startMin) * PX; const h = Math.max(20, (Math.max(p.end, p.start + 15) - p.start) * PX);
                const style = { top, height: h, left: `calc(${(p.lane / p.lanes) * 100}% + 1px)`, width: `calc(${100 / p.lanes}% - 2px)` };
                if (p.item.kind === 'off') return <div key={p.item.key} style={style} className="absolute z-[1] overflow-hidden rounded border border-dashed border-line bg-surface-2 px-1 text-[10px] text-muted" title={p.item.label}>{p.item.label}</div>;
                if (p.item.kind === 'fixed') {
                  const f = p.item.fixed; const conflict = f.tag === 'conflict';
                  return (
                    <button key={p.item.key} type="button" style={style} onClick={() => onFixed(f)} aria-label={`Fixed: ${f.title}, ${fmtTime(c.start)} to ${fmtTime(c.end)}${conflict ? ', conflict, your decision' : ''}`}
                      className={cn('absolute z-[2] overflow-hidden rounded border px-1 py-0.5 text-left text-[11px] hover:shadow-card', conflict ? 'border-terracotta bg-terracotta-soft text-terracotta-ink' : 'border-primary/60 bg-primary/15 text-ink')}>
                      <span className="flex items-center gap-1 font-medium"><Lock className="h-3 w-3 shrink-0" aria-label="Locked" />{f.title}</span>{fmtTime(c.start)}{conflict && <span className="block">Conflict, your decision</span>}
                    </button>
                  );
                }
                const b = p.item.block;
                return (
                  <button key={p.item.key} type="button" style={style} data-block-id={b.id} onClick={() => onBlock(b)}
                    aria-label={`${blockLabel(b)}, ${fmtTime(c.start)} to ${fmtTime(c.end)}, ${b.status === 'accepted' ? 'accepted' : 'proposed'}${b.routine ? ', routine' : ''}`}
                    className={cn('absolute z-[2] overflow-hidden rounded border px-1 py-0.5 text-left text-[11px] hover:shadow-card', blockClass(b))}>
                    <span className="flex items-center gap-1 font-medium">{b.routine && <Repeat className="h-3 w-3 shrink-0" aria-label="Routine" />}{blockLabel(b)}</span>{fmtTime(c.start)}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function MonthGrid({ data, anchor, onOpenDay }: { data: PlanCalendar; anchor: string; onOpenDay: (date: string) => void }) {
  const { from, to } = rangeFor('month', anchor); const days = daysIn(from, to);
  return (
    <div role="region" aria-label="Month calendar" className="overflow-x-auto rounded-card border border-line bg-surface">
      <div className="grid min-w-[320px] grid-cols-7 text-xs">
        {[1, 2, 3, 4, 5, 6, 0].map((w) => <div key={w} className="border-b border-line bg-surface-2 px-1 py-1 text-center font-medium text-muted">{WEEKDAYS[w]}</div>)}
        {days.map((d) => {
          const inMonth = d.slice(0, 7) === anchor.slice(0, 7);
          const accepted = data.blocks.filter((b) => dateOf(b.start) === d && b.status === 'accepted'); const proposed = data.blocks.filter((b) => dateOf(b.start) === d && b.status === 'proposed');
          const fixed = data.fixed.filter((f) => dateOf(f.start) === d);
          return (
            <button key={d} type="button" onClick={() => onOpenDay(d)} data-testid={`month-${d}`}
              aria-label={`${fmtDay(d)}: ${fixed.length} fixed, ${accepted.length} accepted, ${proposed.length} proposed`}
              className={cn('flex h-20 w-full flex-col items-start gap-0.5 border-b border-l border-line p-1 text-left hover:bg-surface-2 sm:h-24', !inMonth && 'bg-surface-2/50 text-muted', d === data.today && 'bg-primary/5')}>
              <span className={cn('text-xs font-medium', d === data.today && 'text-primary')}>{Number(d.slice(8))}</span>
              {fixed.length > 0 && <span className="flex w-full items-center gap-1 truncate rounded bg-primary/15 px-1 text-[10px]"><Lock className="h-2.5 w-2.5" aria-hidden="true" />{fixed.length} fixed</span>}
              {accepted.length > 0 && <span className="w-full truncate rounded bg-olive-soft px-1 text-[10px] text-olive-ink">{accepted.length} planned</span>}
              {proposed.length > 0 && <span className="w-full truncate rounded border border-dashed border-dusty bg-dusty-soft px-1 text-[10px] text-dusty-ink">{proposed.length} proposed</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
