'use strict';
// Resumable HTTPS downloads with progress. Uses Electron's net module when
// available (it follows the system proxy), and Node's https otherwise.
const fs = require('fs');
const path = require('path');
const https = require('https');

const UA = 'Tweenwave/1.0';

function request(url, headers, redirects = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': UA, ...headers } }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirects > 10) return reject(new Error('Too many redirects'));
        const next = new URL(res.headers.location, url).toString();
        return resolve(request(next, headers, redirects + 1));
      }
      resolve(res);
    });
    req.on('error', reject);
    req.setTimeout(60000, () => req.destroy(new Error('The download stopped responding')));
  });
}

async function getJson(url) {
  const res = await request(url, { Accept: 'application/json' });
  if (res.statusCode !== 200) { res.resume(); throw new Error(`${url} answered ${res.statusCode}`); }
  let body = '';
  res.setEncoding('utf8');
  for await (const chunk of res) body += chunk;
  return JSON.parse(body);
}

// Downloads to dest + '.part', then renames. Picks up where it left off.
async function download(url, dest, onProgress, signal) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const part = dest + '.part';
  let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
  const res = await request(url, have ? { Range: `bytes=${have}-` } : {});
  if (signal && signal.aborted) { res.destroy(); throw new Error('cancelled'); }
  if (res.statusCode === 416 && have) {
    // The server says there is nothing left after what we have.
    res.resume();
    const full = Number(String(res.headers['content-range'] || '').split('/')[1]);
    if (full && have === full) {
      await finish(part, dest);
      onProgress && onProgress(have, have);
      return dest;
    }
    fs.rmSync(part, { force: true }); // the leftover doesn't match; start clean
    return download(url, dest, onProgress, signal);
  }
  if (res.statusCode === 200 && have) have = 0; // server ignored the range; start over
  if (res.statusCode !== 200 && res.statusCode !== 206) {
    res.resume();
    const e = new Error(`Download failed (${res.statusCode}) for ${path.basename(dest)}`);
    e.status = res.statusCode;
    throw e;
  }
  const len = Number(res.headers['content-length'] || 0);
  const total = len ? len + have : 0;
  const out = fs.createWriteStream(part, { flags: have ? 'a' : 'w' });
  let got = have;
  let last = 0;
  // A full or locked drive shows up here. Without a listener it would crash the app.
  let writeError = null;
  out.on('error', e => { writeError = e; res.destroy(e); });
  const abort = () => res.destroy(new Error('cancelled'));
  if (signal) signal.addEventListener('abort', abort, { once: true });
  try {
    for await (const chunk of res) {
      got += chunk.length;
      if (writeError) throw writeError;
      if (!out.write(chunk)) {
        await new Promise(r => {
          const done = () => { out.off('drain', done); out.off('error', done); r(); };
          out.on('drain', done);
          out.on('error', done);
        });
        if (writeError) throw writeError;
      }
      const now = Date.now();
      if (now - last > 250) { last = now; onProgress && onProgress(got, total); }
    }
  } catch (e) {
    throw writeError || e;
  } finally {
    await new Promise(r => { if (out.destroyed) r(); else out.end(() => r()); });
    if (signal) signal.removeEventListener('abort', abort);
  }
  if (writeError) throw writeError;
  if (total && got < total) throw new Error(`Download of ${path.basename(dest)} ended early; press Download again to resume`);
  await finish(part, dest);
  onProgress && onProgress(got, total || got);
  return dest;
}

// Antivirus tools on Windows can hold a new file for a moment, so try a few times.
async function finish(part, dest) {
  for (let i = 0; ; i++) {
    try { fs.renameSync(part, dest); return; } catch (e) {
      if (i >= 9 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      await new Promise(r => setTimeout(r, 500));
    }
  }
}

// Turn a technical failure into something a person can act on.
function plainError(err) {
  const code = err && err.code;
  const msg = (err && err.message) || String(err);
  if (code === 'ENOSPC') return 'The drive is full. Free up some space, or change the Models folder below, then try again.';
  if (['EPERM', 'EACCES', 'EBUSY', 'EROFS'].includes(code)) return "Windows or your antivirus wouldn't let Tweenwave save the file. Try again, or change the Models folder below.";
  if (['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH'].includes(code)) return "Couldn't reach the download site. Check your internet connection, then try again.";
  if (['ECONNRESET', 'ETIMEDOUT', 'EPIPE'].includes(code) || /aborted|stopped responding|socket hang up|ended early/i.test(msg)) {
    return 'The connection dropped. Press Try again and it carries on where it stopped.';
  }
  if (/certificate|CERT_/i.test(msg + ' ' + code)) return "The secure connection to the download site couldn't be checked. Antivirus web scanning or a filtered network can cause this.";
  if (err && err.status) return `The download site answered with error ${err.status}. Try again in a little while.`;
  return msg;
}

module.exports = { download, getJson, plainError };
