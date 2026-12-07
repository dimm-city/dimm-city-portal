const crypto = require('crypto');
const fs = require('fs');
const Q = '/tmp/claude-0/s/194657078490/scratchpad/reviewDice/queue.json';
const orig = crypto.randomInt;
crypto.randomInt = function (a, b, cb) {
  try {
    const q = JSON.parse(fs.readFileSync(Q, 'utf8'));
    if (q.length) { const v = q.shift(); fs.writeFileSync(Q, JSON.stringify(q)); return v; }
  } catch {}
  return orig.apply(this, arguments);
};
require('module').syncBuiltinESMExports();
