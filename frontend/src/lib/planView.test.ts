import { describe, expect, it } from 'vitest';
import { changesOf, partLabel, sortBlocks } from './planView';
import type { PlanBlock } from './types';

const blk = (o: Partial<PlanBlock>): PlanBlock => ({ id: 'x', taskId: 't', title: 'T', start: '2026-12-04T09:00', end: '2026-12-04T10:00', minutes: 60, status: 'proposed', tag: 'proposed', partIndex: 1, partCount: 1, reason: null, changed: false, priority: 'Medium', routine: false, kind: 'flexible', score: null, movedFrom: null, ...o });

describe('plan view helpers', () => {
  it('labels split parts as "1 of 2" and nothing for whole tasks', () => { expect(partLabel(blk({ partIndex: 1, partCount: 2 }))).toBe('1 of 2'); expect(partLabel(blk({}))).toBeNull(); });
  it('sorts by start then title', () => {
    const r = sortBlocks([blk({ id: 'b', title: 'B', start: '2026-12-04T10:00' }), blk({ id: 'c', title: 'C' }), blk({ id: 'a', title: 'A' })]);
    expect(r.map((x) => x.id)).toEqual(['a', 'c', 'b']);
  });
  it('before -> after changes come only from moved blocks', () => {
    const c = changesOf([blk({ id: 'm', movedFrom: { start: '2026-12-04T09:00', end: '2026-12-04T10:00' }, start: '2026-12-04T11:00', end: '2026-12-04T12:00' }), blk({ id: 'n' })]);
    expect(c).toEqual([{ id: 'm', title: 'T', from: { start: '2026-12-04T09:00', end: '2026-12-04T10:00' }, to: { start: '2026-12-04T11:00', end: '2026-12-04T12:00' } }]);
  });
});
