'use strict';
const { validateBody } = require('../../http/validate');
const postpone = (b) => validateBody(b ?? {}, { days: { type: 'int', min: 1, max: 30 }, reason: { type: 'string', maxLength: 200 }, confirm: { type: 'boolean' } });
module.exports = { postpone };
