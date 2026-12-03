// Pure helpers for the plan UI (status tags, wording, grouping). No React, no network.
import type { BlockTag, Importance, PlanBlock } from './types';
import type { Tone } from '../components/ui/Badge';

export const TAG_LABEL: Record<BlockTag, string> = { proposed: 'Proposed', moved: 'Moved', edited: 'Edited', accepted: 'Accepted', fixed: 'Fixed', conflict: 'Conflict, your decision' };
export const TAG_TONE: Record<BlockTag, Tone> = { proposed: 'dusty', moved: 'amber', edited: 'olive', accepted: 'olive', fixed: 'neutral', conflict: 'terracotta' };
export const PRIORITY_TONE: Record<Importance, Tone> = { Critical: 'terracotta', High: 'amber', Medium: 'olive', Low: 'dusty' };

/** "Task name" with "1 of 2" appended for split tasks. */
export const partLabel = (b: Pick<PlanBlock, 'partIndex' | 'partCount'>): string | null => (b.partCount > 1 ? `${b.partIndex} of ${b.partCount}` : null);

/** Proposals ordered by time, then title (stable, so the card grid does not jump around). */
export const sortBlocks = <T extends { start: string; title: string }>(xs: T[]): T[] => [...xs].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.title.localeCompare(b.title)));

export interface Change { id: string; title: string; from: { start: string; end: string }; to: { start: string; end: string } }
/** Before -> after list for the "Approve all changes" panel. */
export const changesOf = (moves: PlanBlock[]): Change[] => sortBlocks(moves).filter((m) => m.movedFrom).map((m) => ({ id: m.id, title: m.title, from: m.movedFrom!, to: { start: m.start, end: m.end } }));
