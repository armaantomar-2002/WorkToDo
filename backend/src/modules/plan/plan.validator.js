'use strict';
const { validateBody, validateQuery, validationError } = require('../../http/validate');

const norm = (s) => s.replace(' ', 'T').slice(0, 16);
const selection = (b) => {
  const d = validateBody(b ?? {}, { blockIds: { type: 'uuidList' }, all: { type: 'boolean' } });
  if (!d.all && !(d.blockIds && d.blockIds.length)) throw validationError([{ field: 'blockIds', message: 'choose at least one block, or send all: true' }]);
  return d;
};
const edit = (b) => {
  const d = validateBody(b, { startAt: { type: 'datetime', required: true }, endAt: { type: 'datetime', required: true } });
  const s = norm(d.startAt); const e = norm(d.endAt);
  if (!(e > s)) throw validationError([{ field: 'endAt', message: 'must be after the start time' }]);
  return { startAt: s, endAt: e };
};
const calendarQuery = (q) => {
  const d = validateQuery(q, { from: { type: 'date' }, to: { type: 'date' } });
  if (!d.from || !d.to) throw validationError([{ field: d.from ? 'to' : 'from', message: 'is required (YYYY-MM-DD)' }]);
  const days = (Date.parse(d.to) - Date.parse(d.from)) / 86400000;
  if (days < 0) throw validationError([{ field: 'to', message: 'must not be before from' }]);
  if (days > 42) throw validationError([{ field: 'to', message: 'the calendar range is limited to 43 days' }]);
  return d;
};
module.exports = { selection, edit, calendarQuery };
