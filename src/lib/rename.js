'use strict';
const fs = require('fs');
const path = require('path');

// The app used to be called Tweenwave. Its settings, clips and gigabytes of models
// sit in folders with that name, so keep using an old folder where there is one,
// unless the new folder is already in use. Nothing gets moved or copied.
// markers: a folder counts as in use if it holds any of these.
function keepOld(now, old, ...markers) {
  const used = (dir) => (markers.length ? markers : ['']).some((m) => fs.existsSync(path.join(dir, m)));
  return !used(now) && used(old) ? old : now;
}
module.exports = { keepOld };
