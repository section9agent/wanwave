'use strict';
// Drives the real window with the fake engine and saves screenshots + clips.
// Run: WANWAVE_SELFTEST=<outdir> WANWAVE_USERDATA=<dir> electron .
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

module.exports = function (win) {
  const out = process.env.WANWAVE_SELFTEST;
  fs.mkdirSync(out, { recursive: true });
  const log = m => { fs.appendFileSync(path.join(out, 'selftest.log'), m + '\n'); console.log(m); };
  const js = code => win.webContents.executeJavaScript(code, true);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const shot = async name => { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(out, name), img.toPNG()); log('screenshot ' + name); };
  win.webContents.on('console-message', (_e, level, message) => log(`[renderer ${level}] ${message}`));
  win.webContents.once('did-finish-load', async () => {
    try {
      await wait(800);
      await shot('01-setup.png');
      const testDir = path.join(__dirname);
      if (process.env.WANWAVE_REAL) {
        // One short clip with the real engine and model files, on the processor.
        const [a, b, prompt, secs = '1'] = process.env.WANWAVE_REAL.split('|');
        await js(`__tw.showTab('make'); __tw.setImage('start', ${JSON.stringify(a)})`);
        await js(`__tw.setImage('end', ${JSON.stringify(b)})`);
        await js(`document.getElementById('prompt').value = ${JSON.stringify(prompt)}; document.getElementById('seconds').value = ${Number(secs)}; document.getElementById('seconds').dispatchEvent(new Event('input')); document.getElementById('seed').value = 42; document.getElementById('device').value = 'cpu'; document.getElementById('go').click()`);
        let last = '';
        for (;;) {
          await wait(1000);
          const now = await js(`[document.getElementById('phase').textContent, document.getElementById('stepLabel').textContent].join(' | ')`);
          if (now !== last) log(now);
          last = now;
          if (!(await js('__tw.state.busy'))) break;
        }
        await wait(1500);
        log('result: ' + await js(`document.getElementById('resultText').textContent`));
        log('error: ' + await js(`document.getElementById('errorBox').textContent`));
        await shot('real-done.png');
        return app.quit();
      }
      await js(`__tw.showTab('make')`);
      await js(`__tw.setImage('start', ${JSON.stringify(path.join(testDir, 'start.png'))})`);
      await js(`__tw.setImage('end', ${JSON.stringify(path.join(testDir, 'end.png'))})`);
      await js(`document.getElementById('prompt').value = 'A chrome ball on a neon grid. (0:00-0:03) The ball rolls to the right. (0:03-0:08) The sun sets into night. (0:08-0:10) The stars come out.'; document.getElementById('seconds').value = 12; document.getElementById('seconds').dispatchEvent(new Event('input')); document.getElementById('seed').value = 7;`);
      await wait(300);
      await shot('02-make-filled.png');
      await js(`document.getElementById('go').click()`);
      await wait(1500);
      await shot('03-working.png');
      for (let i = 0; i < 240; i++) {
        const busy = await js('__tw.state.busy');
        if (!busy) break;
        await wait(500);
      }
      await wait(1200);
      const err = await js(`document.getElementById('errorBox').hidden ? '' : document.getElementById('errorBox').textContent`);
      const res = await js(`document.getElementById('resultText').textContent`);
      log('result: ' + res);
      if (err) log('error: ' + err);
      // Each part must have been given its own movement and nobody else's.
      const clips = path.join(process.env.WANWAVE_USERDATA, 'clips');
      const dir = fs.readdirSync(clips).sort().pop();
      const asked = [...fs.readFileSync(path.join(clips, dir, 'engine-log.txt'), 'utf8').matchAll(/ -p "((?:[^"\\\\]|\\\\.)*)"/g)].map(m => m[1]);
      asked.forEach((t, i) => log(`part ${i + 1} was asked: ${t}`));
      await shot('04-done.png');
      // Quick preview path, 3 seconds, no end image
      await js(`document.getElementById('seconds').value = 3; document.getElementById('seconds').dispatchEvent(new Event('input')); document.getElementById('preview').click()`);
      for (let i = 0; i < 120; i++) { if (!(await js('__tw.state.busy'))) break; await wait(300); }
      await wait(800);
      log('preview: ' + await js(`document.getElementById('resultText').textContent`));
      await shot('05-preview.png');
      // 5B still works after switching away from 14B
      await js(`document.getElementById('quality').value = 'turbo'; document.getElementById('quality').dispatchEvent(new Event('change'))`);
      await wait(300);
      await shot('05b-five-b.png');
      await js(`document.getElementById('quality').value = 'fourteen'; document.getElementById('quality').dispatchEvent(new Event('change'))`);
      // Out-of-memory message path
      process.env.FAKE_OOM = '1';
      await js(`document.getElementById('seconds').value = 1; document.getElementById('seconds').dispatchEvent(new Event('input')); document.getElementById('go').click()`);
      for (let i = 0; i < 60; i++) { await wait(400); if (!(await js('__tw.state.busy'))) break; }
      delete process.env.FAKE_OOM;
      log('oom message: ' + await js(`document.getElementById('errorBox').textContent`));
      await shot('06-memory-error.png');
      await js(`__tw.showTab('history')`);
      await wait(1000);
      await shot('07-history.png');
      await js(`__tw.showTab('setup')`);
      await wait(500);
      await js(`document.getElementById('checkEngine').click()`);
      await wait(1500);
      await shot('08-setup-ready.png');
    } catch (e) {
      log('SELFTEST FAILED: ' + (e.stack || e));
    }
    app.quit();
  });
};
