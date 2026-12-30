'use strict';
// Pure helpers: frame math, piece planning and sd-cli argument building.
// No Electron imports here, so this file can be tested with plain Node.

const MAX_SECONDS = 15;

// Wan 2.2 TI2V wants a frame count of 4n + 1 (its video VAE packs 4 frames per step).
function framesFor(seconds, fps) {
  const s = Math.min(Math.max(Number(seconds) || 0, 0.25), MAX_SECONDS);
  const intervals = Math.max(4, Math.round((s * fps) / 4) * 4);
  return intervals + 1;
}

function secondsFor(frames, fps) {
  return (frames - 1) / fps;
}

// Split one clip into pieces. Each piece shares its first frame with the
// last frame of the piece before it, so the joined clip has no jump.
// mode: 'auto' | 'chain' | 'single'
function planPieces(totalFrames, mode, maxPieceFrames) {
  const maxIntervals = Math.max(4, Math.floor((maxPieceFrames - 1) / 4) * 4);
  const totalIntervals = totalFrames - 1;
  const chain = mode === 'chain' || (mode === 'auto' && totalIntervals > maxIntervals);
  if (!chain || totalIntervals <= maxIntervals) {
    return [{ index: 0, frames: totalFrames }];
  }
  const count = Math.ceil(totalIntervals / maxIntervals);
  const units = totalIntervals / 4; // number of 4-frame blocks to share out
  const base = Math.floor(units / count);
  let extra = units - base * count;
  const pieces = [];
  for (let i = 0; i < count; i++) {
    let u = base + (extra > 0 ? 1 : 0);
    if (extra > 0) extra--;
    pieces.push({ index: i, frames: u * 4 + 1 });
  }
  return pieces;
}

// ---------- timings written in the prompt ----------
// A longer clip is made in parts, and every part starts its own clock at zero. Handed
// the whole list, each of them starts it from the top. So the app reads the timings
// itself and gives each part only what belongs there.

const CLOCK = '\\d+:[0-5]\\d(?:\\.\\d+)?';
const TIME = `(${CLOCK}|\\d+(?:\\.\\d+)?)([\\s-]?(?:seconds?|secs?|s)(?![a-z]))?`;
const toSeconds = t => { const [a, b] = t.split(':'); return b === undefined ? Number(a) : Number(a) * 60 + Number(b); };
const MIN_PIECE = 17; // frames. A part shorter than about a second falls apart.
const HOLD = 'Everything holds still.';
const LAND = 'It moves smoothly into the final pose and stops.';
// Goes after whatever is asked of the part that ends on the end drawing. Words that
// end somewhere else lose against that drawing: "jumps high into the air" and a
// drawing that stands on the ground gave no jump at all. With this it jumps and lands.
// It doesn't say "and stops": that worked no better, and clips get joined together.
const ENDS = 'Then it moves smoothly into the final pose.';

// One way of writing for the rest to deal with: "two seconds" -> "2 seconds",
// "between 2 and 4 seconds" -> "from 2 to 4 seconds", "the first second" -> "the first 1 second".
const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen'];
function digits(text) {
  const word = NUMBERS.join('|');
  return text.replace(/\*\*|__/g, '').replace(/\bhalf an? second\b/gi, '0.5 seconds')
    .replace(/\b(first|next|following|last|final)\s+(?=second\b)/gi, '$1 1 ')
    .replace(/\bsec(?:ond)?s?\s+(\d+(?:\.\d+)?)\s*(?:to|-|\u2013|until|through)\s*sec(?:ond)?s?\s+(\d+(?:\.\d+)?)/gi, '$1 to $2 seconds')
    .replace(/\bframes?\s+(\d+)\s*(?:to|-|\u2013|until|through)\s*frames?\s+(\d+)/gi, 'frames $1 to $2')
    .replace(/^(\D*)\buntil\s+(?:the\s+)?(\d+(?:\.\d+)?)[\s-]*(?:seconds?|secs?|s)\b(?:\s+mark\b)?/i, '$1for the first $2 seconds')
    .replace(new RegExp(`\\b(${word})(?=(?:\\s*(?:to|-|\u2013|until)\\s*(?:${word}|\\d+))?[\\s-]+(?:seconds?|secs?)\\b)`, 'gi'), w => String(NUMBERS.indexOf(w.toLowerCase())))
    .replace(new RegExp(`((?:to|-|\u2013|until)\\s*)(${word})(?=[\\s-]+(?:seconds?|secs?)\\b)`, 'gi'), (_, a, w) => a + NUMBERS.indexOf(w.toLowerCase()))
    .replace(new RegExp(`\\bbetween(\\s+(?:${CLOCK}|\\d+(?:\\.\\d+)?)\\s?(?:seconds?|secs?|s)?)\\s+and\\s+(?=\\d)`, 'gi'), 'from$1 to ');
}

// Times told in relation to something else: "for the first 2 seconds", "3 seconds later".
const LENGTH = '(\\d+(?:\\.\\d+)?)\\s?(?:seconds?|secs?|s)\\b';
function findRelative(text) {
  const marks = [];
  const scan = (re, make) => { for (const m of text.matchAll(new RegExp(re, 'gi'))) marks.push({ ...make(m), start: m.index, end: m.index + m[0].length }); };
  scan(`\\b(?:(?:in|for|during|over)\\s+)?(?:the\\s+)?(first|next|following|last|final)\\s+${LENGTH}\\s*[:,]?`, m => ({ how: /first/i.test(m[1]) ? 'first' : /last|final/i.test(m[1]) ? 'last' : 'next', len: Number(m[2]) }));
  scan(`(?<=^\\s*|[.;!\\n]\\s*|\\bthen\\s+)for\\s+${LENGTH}\\s*[:,]?`, m => ({ how: 'next', len: Number(m[1]) }));
  scan(`\\b${LENGTH}\\s+(?:later|after\\s+that)\\b\\s*[:,]?`, m => ({ how: 'later', len: Number(m[1]) }));
  scan(`\\bafter\\s+another\\s+${LENGTH}\\s*[:,]?`, m => ({ how: 'later', len: Number(m[1]) }));
  return marks;
}

// "She waves for 2 seconds, then jumps (1 second)": each length belongs to the
// words before it. Only when every one is followed by a clear "and next".
function readLengths(text) {
  text = text.replace(/(^\s*|[\n)]\s*)\d+[.)]\s+/g, '$1, '); // "1. she waves"
  const length = `\\s*(?:\\bfor\\s+(?:about\\s+|around\\s+)?${LENGTH}|\\(\\s*(?:for\\s+)?(?:about\\s+|around\\s+)?${LENGTH}\\s*\\))`;
  const marks = [...text.matchAll(new RegExp(`${length}(?=\\s*(?:$|[.,;!\\n]|(?:and\\s+)?then\\b|before\\b))`, 'gi'))];
  if (!marks.length || marks.length !== [...text.matchAll(new RegExp(length, 'gi'))].length) return null;
  let first = text.slice(0, marks[0].index).trim();
  if (!tidy(first)) return null;
  // Whole sentences before the one with the first length describe the clip.
  const cut = Math.max(...['. ', '! ', '? ', '\n'].map(x => first.lastIndexOf(x)));
  const always = cut > 0 ? tidy(first.slice(0, cut + 1)) : '';
  if (cut > 0) first = first.slice(cut + 1);
  const beats = [];
  let t = 0;
  marks.forEach((m, i) => {
    const prev = i && marks[i - 1].index + marks[i - 1][0].length;
    const len = Number(m[1] || m[2]);
    beats.push({ from: t, to: t + len, text: tidy(i ? text.slice(prev, m.index) : first) });
    t += len;
  });
  const last = marks[marks.length - 1];
  const rest = tidy(text.slice(last.index + last[0].length).replace(/^[\s,]*before\b/i, ''));
  if (rest) beats.push({ from: t, to: null, text: rest });
  return beats.every(b => b.text && (b.to === null || b.to > b.from)) ? { always, beats: carrySubject(beats) } : null;
}

// Every spot in the text that reads as a time on the clip's clock. Lengths of time
// ("waits for 2 seconds", "she waves (2 seconds)") are not spots on the clock.
function findTimes(text, fps) {
  const re = new RegExp(`${TIME}(?:\\s*(?:-|\\u2013|\\u2014|~|to|until|through)\\s*${TIME})?`, 'gi');
  const marks = [];
  let m;
  while ((m = re.exec(text))) {
    let [, a, unitA, b, unitB] = m;
    let end = re.lastIndex;
    // "0:02 - 3 birds": the second number is not a time
    if (b !== undefined && a.includes(':') !== b.includes(':')) {
      b = unitB = undefined;
      end = m.index + a.length + (unitA || '').length;
      re.lastIndex = end;
    }
    const before = text.slice(0, m.index);
    const after = text.slice(end);
    const lead = /(?:^|[\s([{,.;])((?:(?:starting|beginning|right|exactly|precisely)\s+)?(?:(?:(?:from|at|on|by)\s+)?(?:frames?|seconds?|secs?)|from|(?:at|by)(?:\s+the)?|after|@|time|t\s*=|s)\s*:?\s*)$/i.exec(before);
    // Animators count in frames: "frames 1-16" is the first second at 16 fps.
    const frames = lead && /frames?\s*:?\s*$/i.test(lead[1]);
    const from0 = frames ? Math.max(0, Number(a) - 1) / fps : toSeconds(a);
    const to0 = b === undefined ? null : frames ? Number(b) / fps : toSeconds(b);
    if (!(from0 >= 0 && from0 <= MAX_SECONDS)) continue; // no clip is that long, so it means something else
    if (/[\d:.]$/.test(before) || /^(?::\d|\.\d|%|st\b|nd\b|rd\b|th\b|\s*[ap]\.?m\b)/i.test(after)) continue;
    if (!a.includes(':') && /\b(?:for|about|around|every|within|in|over|lasts?|takes?|another|last|next|than|waits?|pauses?|holds?|an?)[ \t]+$/i.test(before)) continue;
    if (/^\s*-?\s*(?:later|long|pause|hold|ago|apart|delay|after|before|clip|video|animation|loop|shot|scene)\b/i.test(after)) continue;
    const open = /[([{]\s*$/.exec(lead ? before.slice(0, before.length - lead[1].length) : before);
    const mark = /^\s*(?:mark\b|in(?=\s*[,:]))/i.exec(after); // '2 seconds in, she jumps'
    if (mark) end += mark[0].length;
    const rest = text.slice(end);
    const close = /^\s*[)\]}]/.exec(rest);
    const colon = /^\s*(?::|=|->|\u2192|[-\u2013\u2014](?=\s))/.exec(close ? rest.slice(close[0].length) : rest);
    const fresh = /(?:^|[\n.!?;,]|\bthen|\band)\s*[-*\u2022]?\s*$/i.test(before);
    const timed = a.includes(':') || unitA || unitB || (lead && /(?:^|\s)(?:seconds?|secs?|s|time|t\s*=)\s*:?\s*$/i.test(lead[1]));
    const bracket = open && close;
    // "she waves (2 seconds), then" is how long, "[2s] she waves" is when.
    const howLong = b === undefined && unitA && bracket && !lead && /[a-z]['")]*\s*[([{]\s*$/i.test(before)
      && /^\s*(?:$|[.,;!\n]|(?:and\s+)?then\b|before\b|\d+[.)]\s)/i.test(rest.slice(close[0].length));
    const ok = frames ? colon || b !== undefined || !/^f/i.test(lead[1])
      : b !== undefined ? timed || colon || bracket
      : timed && (a.includes(':') || lead || colon || bracket || fresh);
    if (!ok) continue;
    let from = m.index, to = end;
    if (lead) from -= lead[1].length;
    if (open) from -= open[0].length;
    if (close) to += close[0].length;
    if (colon) to += colon[0].length;
    marks.push({ from: from0, to: to0, start: from, end: to, howLong, bare: !lead && !a.includes(':') });
    re.lastIndex = Math.max(re.lastIndex, to);
  }
  return marks.every(m => m.howLong) ? [] : marks;
}

// Trim what is left around a movement once its timing is taken out.
function tidy(t) {
  t = t.replace(/\s+/g, ' ').trim();
  for (const [o, c] of ['()', '[]', '{}']) {
    const count = ch => t.split(ch).length - 1;
    while (count(c) > count(o)) t = t.slice(0, t.lastIndexOf(c)) + t.slice(t.lastIndexOf(c) + 1);
    while (count(o) > count(c)) t = t.slice(0, t.indexOf(o)) + t.slice(t.indexOf(o) + 1);
  }
  t = t.replace(/^[\s,;:.!?|/\-\u2013\u2014*\u2022]+/, '').replace(/^(?:and\s+then|then|and)\b[\s,]*/i, '')
    .replace(/^first,?\s+(?=(?:the|an?|she|he|they|it|her|his|their|its)\b)/i, '')
    .replace(/[\s,;:|/\-\u2013\u2014*\u2022]+$/, '').replace(/[\s,]+(?:and\s+then|then|and)$/i, '').trim();
  return t && t[0].toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? '' : '.');
}

// "She waves for 2 seconds, then jumps": the part that jumps never sees the word
// "she", so the one who does it is carried over from the first movement. Only when
// the word is clearly something she does: "leaves fall around her" stays as it is.
const NOT_DOING = /^(?:his|its|this|is|was|has|does|leaves|birds|stars|clouds|trees|flowers|petals|sparks|lights|eyes|arms|legs|hands|lips|wings|shadows|bubbles|hearts|morning|evening|lightning|spring|string|king|ring|wing|(?:no|some|any|every)thing|building|ceiling|during)$/i;
const AFTER_DOING = /^(?:up|down|to|towards?|into|in|on|onto|at|over|under|around|away|back|backwards?|forwards?|left|right|her|his|its|their|the|an?|both|one|two|with|and|then|out|off|through|across|along|past|from|for|as|while|again|once|twice|high|low|still|by|against|like|until|before|after|it|him|them|[a-z]+ing)$/i;
function doing(words, i) {
  const w = words[i] || '';
  if (NOT_DOING.test(w) || !/^[a-z]+(?:[^s'\u2019]s|[a-z]ing)$/i.test(w)) return '';
  const next = words.slice(i + 1).find(x => !/ly$/i.test(x));
  return next === undefined || AFTER_DOING.test(next) ? (/ing$/i.test(w) ? 'ing' : 's') : '';
}
function carrySubject(beats) {
  const words = t => t.replace(/[.,;:!?]/g, '').split(' ');
  const first = words(beats[0].text);
  const at = first.findIndex((_, i) => i > 0 && doing(first, i) === 's');
  const who = first.slice(0, Math.max(0, at)).filter(w => !/ly$/i.test(w));
  if (!who.length || who.length > 4 || who.some(w => /^(?:with|in|of|on|at|and|by|from|near|behind)$/i.test(w))) return beats;
  return beats.map((b, i) => {
    const how = i && doing(words(b.text), 0);
    return how ? { ...b, text: `${who.join(' ')}${how === 'ing' ? ' is' : ''} ${b.text[0].toLowerCase()}${b.text.slice(1)}` } : b;
  });
}

// Sentences at the end that describe the clip and not its last movement: "The camera
// stays still", but not "The camera zooms in".
const CLIPWIDE = /\b(?:whole|entire|full)\s+(?:time|clip|video|animation|shot|scene)\b|\b(?:throughout|all\s+along|always|style)\b/i;
const SCENERY = /^\s*(?:(?:the|a|keep|no|static|fixed|locked|still|steady)\s+)*(?:camera|background|framing|view|shot|scene)\b/i;
const STILL = /\b(?:no|not|never|still|static|fixed|locked|steady|stays?|remains?|same|unchanged|doesn['\u2019]?t)\b/i;
const isClipWide = t => CLIPWIDE.test(t) || (SCENERY.test(t) && STILL.test(t));

// Reads a prompt with timings. Returns null when there are none, otherwise
// { always, beats: [{ from, to, text }] }: always goes to every part.
// seconds: the clip's length, for "the last 2 seconds". fps: for "frames 1-16".
function readTimings(text, seconds, fps = 16) {
  text = digits(String(text || ''));
  const near = findRelative(text);
  const marks = [...findTimes(text, fps).filter(m => !near.some(r => m.start < r.end && r.start < m.end)), ...near].sort((a, b) => a.start - b.start);
  if (!marks.length) return readLengths(text);
  // "(2s) she waves (2s) she jumps": times that don't go up are lengths.
  if (marks.every(m => m.bare && m.to === null) && marks.some((m, i) => i && m.from <= marks[i - 1].from)) {
    let t = 0;
    for (const m of marks) { const len = m.from; m.from = t; t += len; m.to = t; }
  }
  for (let i = 0; i < marks.length; i++) {
    const m = marks[i], prev = marks[i - 1];
    if (!m.how) continue;
    const after = prev ? (prev.to === null ? prev.from : prev.to) : 0;
    if (m.how === 'last' && !seconds) return null;
    m.from = m.how === 'first' ? 0 : m.how === 'last' ? Math.max(after, seconds - m.len) : m.how === 'later' ? (prev ? prev.from : 0) + m.len : after;
    m.to = m.how === 'later' ? null : m.how === 'last' ? seconds : m.from + m.len;
  }
  // "Shot 2 (3-6s): she jumps" and "Timeline:" are labels, not things to draw.
  const unlabel = t => t.replace(/(^|[\s.,;!?*#])(?:scene|shot|part|beat|step|phase|segment)\s*#?\d+[\s:.,|*\-\u2013\u2014]*$/i, '$1')
    .replace(/(^|\n)[\s*#_]*(?:timeline|timings?|sequence|storyboard|actions?|movements?)\s*:[\s*_]*$/i, '$1');
  const intro = unlabel(text.slice(0, marks[0].start));
  const parts = marks.map((m, i) => i + 1 < marks.length ? unlabel(text.slice(m.end, marks[i + 1].start)) : text.slice(m.end));
  const last = parts.length - 1;
  let always = '';
  let words = parts;
  // "She waves (0-2s), then jumps (2-4s).": here the times come after the words.
  const follows = tidy(intro) && (!tidy(parts[last])
    || (parts.every(t => /^\s*(?:$|[.,;!?]|(?:and|then|while|as|with)\b)/i.test(t))
      && [intro, ...parts.slice(0, -1)].every(t => /[\p{L}\p{N}'"\u2019)]\s*$/u.test(t))));
  if (follows) {
    words = [intro, ...parts.slice(0, -1)];
    if (/^[\s.,;!?]*(?:and|then|after\s+that)\b/i.test(parts[last])) {
      // One more movement, without a time of its own.
      const m = marks[last];
      marks.push({ from: m.to === null ? m.from + 1 : m.to, to: null });
      words.push(parts[last]);
    } else always = tidy(parts[last].replace(/^[\s.,;!?]*(?:while|as|with)\b/i, ''));
  } else {
    // A line of its own after the last timing describes the whole clip.
    const tail = words[last].replace(/^\s+/, '');
    const nl = tail.indexOf('\n');
    if (nl > 0 && marks.length > 1) { always = tidy(tail.slice(nl)); words[last] = tail.slice(0, nl); }
  }
  const said = words[words.length - 1].match(/[^.!?]+[.!?]*/g) || [];
  const count = said.length;
  while (said.length > 1 && isClipWide(said[said.length - 1])) always = [tidy(said.pop()), always].filter(Boolean).join(' ');
  if (said.length < count) words[words.length - 1] = said.join('');
  if (!follows) {
    if (marks[0].from > 0 && tidy(intro)) { marks.unshift({ from: 0, to: marks[0].from }); words.unshift(intro); }
    else always = [tidy(intro), always].filter(Boolean).join(' ');
  }
  const beats = marks.map((m, i) => ({ from: m.from, to: m.to, text: tidy(words[i]) }));
  // Times that jump backwards can't be laid out on a clock.
  if (beats.some((b, i) => (b.to !== null && b.to <= b.from) || (i && b.from < beats[i - 1].from))) return null;
  return beats.some(b => b.text) ? { always, beats: carrySubject(beats) } : null;
}

// The movements as stretches of the clip, in frames, with no gaps between them.
function layBeats(total, fps, timing, hasEnd) {
  const at = sec => Math.min(total, Math.max(0, Math.round((sec * fps) / 4) * 4));
  const short = MIN_PIECE - 1;
  const beats = [];
  const add = (from, to, text) => { if (to > from) beats.push({ from, to, text }); };
  let done = 0;
  timing.beats.forEach((b, i) => {
    const next = i + 1 < timing.beats.length ? timing.beats[i + 1].from : Infinity;
    const from = at(b.from);
    if (from > done) {
      // A short gap just lets the movement before it breathe.
      if (beats.length && from - done < short) beats[beats.length - 1].to = from;
      else add(done, from, HOLD);
      done = from;
    }
    if (done >= total) return;
    let to = Math.max(done + 4, at(Math.min(b.to === null ? Infinity : b.to, next)));
    // "At 2 seconds she jumps" doesn't say until when, so with an end drawing the
    // last second goes to landing on it.
    const landing = Math.max(short, Math.round(fps / 4) * 4);
    if (hasEnd && b.to === null && next === Infinity && to - done >= 2 * landing) to -= landing;
    add(done, to, b.text || HOLD);
    done = to;
  });
  if (done < total) {
    if (beats.length && total - done < short) beats[beats.length - 1].to = total;
    else add(done, total, HOLD);
  }
  // Time left over at the end is what the clip uses to reach the end drawing.
  if (hasEnd && beats[beats.length - 1].text === HOLD) beats[beats.length - 1].text = LAND;
  return beats;
}

// Where to cut a clip that is longer than one part may be. Every cut costs picture
// quality, so: as few parts as possible, cut where a movement starts, never a part
// under about a second, and then as even as possible.
function chooseCuts(total, starts, maxPieceFrames, fps, hasEnd) {
  const n = total / 4;
  const max = Math.max(1, Math.floor((maxPieceFrames - 1) / 4));
  const min = (MIN_PIECE - 1) / 4;
  const edges = [...starts.map(f => f / 4), n];
  const best = [{ cost: 0, from: 0 }];
  for (let e = 1; e <= n; e++) {
    best[e] = { cost: Infinity, from: 0 };
    let cut = 0;
    if (!edges.includes(e)) {
      // In the middle of a movement: only when it is too long for one part.
      cut = 150 + (Math.min(...edges.map(x => Math.abs(x - e))) < min ? 60 : 0);
    }
    for (let s = Math.max(0, e - max); s < e; s++) {
      const len = e - s;
      const cost = best[s].cost + 100 + cut + 10 * (len / max) ** 2
        + (len < min && len < n ? 1000 : 0)
        + (e === n && hasEnd && len < n && len * 4 < 2 * fps ? 40 : 0);
      if (cost < best[e].cost) best[e] = { cost, from: s };
    }
  }
  const cuts = [];
  for (let e = n; e > 0; e = best[e].from) cuts.unshift([best[e].from * 4, e * 4]);
  return cuts;
}

// Lays the movements out over the clip's parts. Each part gets its own stretch of
// the list, with the times counted from its own start: the model follows "0-1
// seconds: she stands still. 1-2 seconds: she jumps." (measured: she moved two
// frames after the 1 second mark), but every part begins at zero again. pace: how
// many frames make a second to the model, whatever speed the clip is played at.
function planTimed(totalFrames, fps, timing, maxPieceFrames, hasEnd, pace) {
  const total = totalFrames - 1;
  const beats = layBeats(total, fps, timing, hasEnd);
  const sec = f => String(+(f / (pace || fps)).toFixed(2));
  const pieces = chooseCuts(total, beats.map(b => b.from), maxPieceFrames, fps, hasEnd).map(([from, to], index) => {
    const mine = beats.filter(b => b.from < to && b.to > from);
    const list = mine.length === 1 ? mine[0].text
      : mine.map(b => `${sec(Math.max(b.from, from) - from)}-${sec(Math.min(b.to, to) - from)} seconds: ${b.text}`).join(' ');
    return { index, frames: to - from + 1, from, to, text: mine.map(b => b.text).join(' '), prompt: [timing.always, list].filter(Boolean).join(' ') };
  });
  return { beats, pieces };
}

// "She sits down. Then she stands up and waves." without any times. Each part of a
// longer clip starts its own clock, so given the whole text, each would begin with
// sitting down. The movements are spread evenly over the clip instead. Sentences about
// how things are ("Her hair is blue.") go to every part. Null for a single movement.
const SO_THEN = /[\s,;]*(?:\b(?:and|but)\s+)?\b(?:then|next|afterwards?|after\s+(?:that|which|this)|finally)\b[\s,]*/i;
const AS_IT_IS = /^(?:(?:the|a|an|her|his|their|its|this|it|she|he|they|there|\w+)\s+){1,4}?(?:is|are|has|have|wears?|looks\s+like)\s+(?!(?!standing|sitting|lying|wearing|holding|facing)\w+ing\b)/i;
// Where someone is at the start stops being true, so only the first movement hears it.
const AT_FIRST = /\b(?:is|are)\s+(?:standing|sitting|lying|facing|in|on|at|by|near|next\s+to|outside|inside)\b/i;
function spreadMoves(text, seconds) {
  let always = [];
  const moves = [];
  let start = '';
  for (const line of String(text || '').split(/\n+/)) for (const s of line.match(/[^.!?]+[.!?]*/g) || []) {
    if (!/[\p{L}\p{N}]/u.test(s)) continue;
    const steps = s.split(SO_THEN).map(tidy).filter(Boolean);
    if (!moves.length && steps.length < 2 && AT_FIRST.test(s)) start = `${start} ${tidy(s)}`.trim();
    else if (steps.length < 2 && (isClipWide(s) || AS_IT_IS.test(tidy(s)) || !/\s/.test(tidy(s)))) always.push(tidy(s));
    else moves.push(...steps);
  }
  if (moves.length < 2) return null;
  const each = seconds / moves.length;
  const beats = moves.map((t, i) => ({ from: i * each, to: (i + 1) * each, text: t }));
  // "The girl looks up, then smiles": the last one named is the one who does it.
  for (let i = 1; i < beats.length; i++) beats[i] = carrySubject([beats[i - 1], beats[i]])[1];
  if (start) beats[0].text = `${start} ${beats[0].text}`;
  return { always: always.join(' '), beats, spread: true };
}

// Everything the screen and the engine need to know about how a clip is cut up.
function planClip(o) {
  const total = framesFor(o.seconds, o.fps);
  const parts = planPieces(total, o.longMode, o.maxPieceFrames);
  const timing = readTimings(o.prompt, secondsFor(total, o.fps), o.fps) || (parts.length > 1 ? spreadMoves(o.prompt, secondsFor(total, o.fps)) : null);
  const pace = o.quality ? (o.quality === 'fourteen' ? 16 : 24) : o.fps; // what each model learned from
  if (timing) return { total, timing, ...planTimed(total, o.fps, timing, o.longMode === 'single' ? total : o.maxPieceFrames, !!o.endImage, pace) };
  return { total, timing, beats: null, pieces: parts.map(p => ({ ...p, prompt: o.prompt || '' })) };
}

// The fixed shapes. Multiples of 32, which Wan 2.2 TI2V needs.
const SIZES = {
  '480p': { landscape: [832, 480], portrait: [480, 832], square: [640, 640] },
  'draft': { landscape: [480, 288], portrait: [288, 480], square: [384, 384] },
  '360p': { landscape: [640, 352], portrait: [352, 640], square: [480, 480] },
  '720p': { landscape: [1280, 704], portrait: [704, 1280], square: [960, 960] }
};

// "Match start image" keeps the picture's own proportions. The model can only draw
// sizes in steps of 16 (5B: 32), so it gets the closest one with about as many
// pixels as the chosen size, and the result is saved at the picture's own size.
// Up to 1.2.0 the picture was cropped to one of the three shapes: 4:3 lost a quarter.
const MAX_SIDE = 4096; // what H.264 can hold
function matchSize(tier, imgW, imgH, step) {
  const [bw, bh] = (SIZES[tier] || SIZES['480p']).landscape;
  const area = bw * bh;
  const ratio = imgW / imgH;
  let best = null;
  for (let w = step * 6; w <= 2048; w += step) for (const h of [Math.floor(w / ratio / step) * step, Math.ceil(w / ratio / step) * step]) {
    if (h < step * 6) continue;
    const size = Math.log((w * h) / area);
    if (size > 0.05) continue;
    const cost = Math.abs(Math.log(w / h / ratio)) * 6 + Math.abs(size);
    if (!best || cost < best.cost) best = { cost, width: w, height: h };
  }
  if (!best) return null; // a very long strip
  const down = Math.min(1, MAX_SIDE / Math.max(imgW, imgH), Math.sqrt(9e6 / (imgW * imgH)));
  const even = v => Math.max(2, Math.floor(Math.round(v * down) / 2) * 2);
  return { width: best.width, height: best.height, shape: 'match', outWidth: even(imgW), outHeight: even(imgH) };
}

function pickSize(tier, shape, imgW, imgH, step = 16) {
  if ((!shape || shape === 'auto') && imgW && imgH) {
    const m = matchSize(tier, imgW, imgH, step);
    if (m) return m;
  }
  const table = SIZES[tier] || SIZES['480p'];
  let s = shape;
  if (!s || s === 'auto') {
    const r = imgW && imgH ? imgW / imgH : 16 / 9;
    s = r > 1.2 ? 'landscape' : r < 0.83 ? 'portrait' : 'square';
  }
  const [w, h] = table[s] || table.landscape;
  return { width: w, height: h, shape: s, outWidth: w, outHeight: h };
}

// The size of the start image, if the clip keeps its proportions.
const wholeOf = o => (o.shape === 'auto' && o.outWidth ? { width: o.outWidth, height: o.outHeight } : null);

// Which size choice an older clip was made with. New ones have it written down.
function tierOf(w, h) {
  return Object.keys(SIZES).find(t => Object.values(SIZES[t]).some(([a, b]) => a === w && b === h)) || null;
}

// Center "cover" crop: the part of the source image that fills the target shape.
// near: a picture whose proportions are this close to the target is used whole.
function coverCrop(srcW, srcH, dstW, dstH, near = 0) {
  if (Math.abs(Math.log((srcW / srcH) / (dstW / dstH))) <= near) return { x: 0, y: 0, width: srcW, height: srcH };
  const target = dstW / dstH;
  const src = srcW / srcH;
  if (src > target) {
    const w = Math.round(srcH * target);
    return { x: Math.round((srcW - w) / 2), y: 0, width: w, height: srcH };
  }
  const h = Math.round(srcW / target);
  return { x: 0, y: Math.round((srcH - h) / 2), width: srcW, height: h };
}

const DEFAULT_NEGATIVE =
  '色调艳丽，过曝，静态，细节模糊不清，字幕，风格，作品，画作，画面，静止，整体发灰，最差质量，低质量，JPEG压缩残留，丑陋的，残缺的，多余的手指，画得不好的手部，画得不好的脸部，畸形的，毁容的，形态畸形的肢体，手指融合，静止不动的画面，杂乱的背景，三条腿，背景人很多，倒着走';

const ANIMATION_STYLE =
  'Flat 2D hand-drawn animation, cel shading, clean line art, solid flat colors. The drawing style stays exactly the same.';
const ANIMATION_NEGATIVE =
  'photorealistic, live action, 3D render, realistic lighting, realistic skin and textures, film grain, motion blur, morphing, warping, ghosting, extra lines, blurry, low quality, JPEG artifacts, subtitles';

// Pictures with see-through areas (common for drawn frames) are put on white.
// bgra: raw pixels with the color already scaled by alpha, changed in place.
function flattenOnWhite(bgra) {
  for (let i = 0; i < bgra.length; i += 4) {
    const gap = 255 - bgra[i + 3];
    if (!gap) continue;
    for (let c = 0; c < 3; c++) bgra[i + c] = Math.min(255, bgra[i + c] + gap);
    bgra[i + 3] = 255;
  }
  return bgra;
}

// Which generated frame to show at position i. "On twos" holds every other
// drawing for two frames, the way most hand-drawn animation is timed.
function shownFrame(i, onTwos) { return onTwos ? i - (i % 2) : i; }

// Presets for the model choices.
const QUALITY = {
  fourteen: { steps: 4, cfg: 1, sampler: 'euler', shift: '5' },
  turbo: { steps: 4, cfg: 1, sampler: 'euler', shift: '' },
  standard: { steps: 25, cfg: 5, sampler: 'euler', shift: '5' }
};

// When to add how much noise for the 14B model, and when to swap its two halves.
// It was trained on exact points (1000, 750, 500, 250 of 1000, bent by shift 5),
// so the engine is given those numbers instead of being left to pick its own.
// The motion half handles everything at or above 0.9, the detail half the rest.
const SWAP_14B = 0.9;
function schedule14(steps, shift) {
  const n = Math.max(2, Math.round(Number(steps)) || 4);
  const s = Number(shift) > 0 ? Number(shift) : 5;
  const sigmas = [];
  for (let i = 0; i < n; i++) {
    const t = 1 - i / n;
    sigmas.push(s * t / (1 + (s - 1) * t));
  }
  // Each half always gets at least one step.
  const high = Math.min(n - 1, Math.max(1, sigmas.filter(x => x >= SWAP_14B).length));
  return { sigmas: [...sigmas, 0], high, low: n - high };
}

// Split a free-text "extra arguments" box into argv entries, honoring quotes.
function splitArgs(text) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(text || ''))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

// What the engine is handed instead of the raw text. It treats brackets as volume
// knobs: (word) is louder, [word] quieter, (word:3) three times as loud. So a
// timing like "(0:05-0:10)" becomes "0:05-0" at TEN times the volume of every real
// word (measured), and BREAK is a command. It also doesn't turn a line break into a
// space, which the model's own text reader does. Someone describing a drawing means
// none of that, so the words go over as plain words.
function plainText(text) {
  return String(text || '')
    .replace(/[\u201c\u201d\u201e]/g, '"').replace(/[\u2018\u2019\u201a]/g, "'")
    .replace(/\s+/g, ' ').trim()
    .replace(/\bBREAK\b/g, 'break')
    .replace(/[\\()[\]]/g, '\\$&');
}

// Build the sd-cli command line for one piece.
function buildArgs(o) {
  let prompt = (o.prompt || '').trim();
  let negative = o.negative;
  const add = more => { prompt = [prompt && !/[.!?]$/.test(prompt) ? `${prompt}.` : prompt, more].filter(Boolean).join(' '); };
  if (o.endImage && o.highNoiseModel && prompt && !prompt.endsWith(LAND)) add(ENDS);
  if (o.animation) {
    // Without this the model tends to treat a drawing like filmed footage.
    add(ANIMATION_STYLE);
    if (negative === DEFAULT_NEGATIVE) negative = ANIMATION_NEGATIVE;
  }
  const two = o.highNoiseModel ? schedule14(o.steps, o.shift) : null;
  const a = ['-M', 'vid_gen',
    '--diffusion-model', o.diffusionModel,
    '--vae', o.vae,
    '--t5xxl', o.textEncoder,
    '-p', plainText(prompt),
    '-i', o.startImage,
    '-W', String(o.width), '-H', String(o.height),
    '--video-frames', String(o.frames),
    '--fps', String(o.fps),
    '--steps', String(two ? two.low : o.steps),
    '--cfg-scale', String(o.cfg),
    '--sampling-method', o.sampler || 'euler',
    '-s', String(o.seed),
    '-o', o.outputPattern,
    '-v'];
  if (two) {
    a.push('--high-noise-diffusion-model', o.highNoiseModel, '--high-noise-steps', String(two.high),
      '--sigmas', two.sigmas.map(x => x.toFixed(4)).join(','));
  } else {
    // Spaces the steps the way the 5B models were trained. The engine's own
    // default spends the last of the 4 Turbo steps on almost nothing and makes
    // one oversized jump before it, which wrecks the picture.
    a.push('--scheduler', 'simple');
    if (o.shift !== '' && o.shift !== undefined && o.shift !== null) a.push('--flow-shift', String(o.shift));
  }
  if (o.endImage) a.push('--end-img', o.endImage);
  if (o.cfg > 1 && negative) a.push('-n', plainText(negative));
  if (o.tae) a.push('--tae', o.tae);
  // 14B with the tiny decoder: small tiles, but the whole clip in one go. Decoding
  // it a few frames at a time restarts the decoder part-way, and the colours jump
  // there (measured: beige turned near white at frame 12 of 17). Small tiles also
  // take a third of the memory: 540 MB instead of 1.7 GB for that clip.
  const whole = !!(two && o.tae);
  if (o.vaeTiling || o.lowMem) a.push('--vae-tiling', '--vae-tile-size', o.vaeTileSize || (whole ? '128x128' : '256x256'));
  // Low memory: read each model from its file only while it is in use, and turn
  // the video into pictures a few frames at a time. --offload-to-cpu would keep a
  // full copy in main memory, which on built-in graphics is the same memory the
  // chip computes in, so the model ends up there twice.
  // Without --disable-prefetch the engine reads the second 14B half while the first
  // is still working: about 10 GB at the peak instead of 5.8.
  if (o.lowMem) {
    a.push('--params-backend', 'disk', '--disable-prefetch');
    if (!whole) a.push('--temporal-tiling');
  } else if (o.offload) a.push('--offload-to-cpu');
  const backends = [];
  if (o.device === 'cpu') backends.push('cpu');
  else if (o.textOnCpu) backends.push('te=cpu');
  if (backends.length) a.push('--backend', backends.join(','));
  if (o.maxVram) a.push('--max-vram', String(o.maxVram));
  if (o.lowMem) a.push('--attn-type', 'flash');
  else if (o.flashAttn) a.push('--flash-attn', 'off,diffusion=on');
  if (o.threads) a.push('-t', String(o.threads));
  a.push(...splitArgs(o.extraArgs));
  return a;
}

// Read sd-cli console output and pull out progress.
const STEP_RE = /(\d+)\/(\d+)\s*-\s*([\d.]+)\s*(s\/it|it\/s)/;
function parseProgress(line) {
  const m = STEP_RE.exec(line);
  if (m) {
    const step = Number(m[1]);
    const total = Number(m[2]);
    let secPerStep = Number(m[3]);
    if (m[4] === 'it/s' && secPerStep > 0) secPerStep = 1 / secPerStep;
    return { kind: 'step', step, total, secPerStep };
  }
  const l = line.toLowerCase();
  // Checked first: these lines often also say "loading" or "decode".
  if (l.includes('out of memory') || l.includes('failed to allocate') || l.includes('outofdevicememory') || l.includes('outofhostmemory')) {
    return { kind: 'error', hint: 'memory' };
  }
  if (l.includes('sampling started')) return { kind: 'phase', phase: 'Making frames' };
  if (l.includes('loading')) return { kind: 'phase', phase: 'Loading models' };
  if (l.includes('decod')) return { kind: 'phase', phase: 'Turning it into pictures' };
  if (l.includes('encod')) return { kind: 'phase', phase: 'Reading the prompt and images' };
  if (l.includes('images saved') || l.includes('save result')) return { kind: 'phase', phase: 'Saving frames' };
  return null;
}

// Follows one engine run from its output. The engine prints the same kind of bar
// for three different jobs (reading the drawings, making frames, turning frames
// into pictures), so a bar only means something once you know which job is on.
// The 14B model also samples in two rounds, each counting from 1.
// feed(line) returns { type: 'step' | 'phase' | 'memory', data } or null.
function trackRun(totalSteps) {
  let stage = 'reading';
  let done = 0;      // steps finished in earlier rounds
  let round = 0;     // steps in the round that is running
  const phase = text => ({ type: 'phase', data: { phase: text } });
  return {
    get stage() { return stage; },
    feed(line) {
      const start = /sampling started:.*\bsteps=(\d+)/.exec(line);
      if (start) {
        done += round;
        round = Number(start[1]);
        stage = 'frames';
        return phase('Making frames');
      }
      const p = parseProgress(line);
      if (!p) return null;
      if (p.kind === 'error') return { type: 'memory', data: p };
      if (p.kind === 'step') {
        if (stage === 'frames') {
          const step = done + p.step;
          if (step >= totalSteps) stage = 'pictures';
          return { type: 'step', data: { step, total: totalSteps, secPerStep: p.secPerStep } };
        }
        return phase(`${stage === 'reading' ? 'Reading your pictures' : 'Turning it into pictures'} (${p.step} of ${p.total})`);
      }
      // Files are loaded again and again in low-memory mode, and some start-up
      // lines mention decoding. Neither says anything new once frames are going.
      if (p.phase === 'Saving frames') return phase(p.phase);
      if (stage === 'reading' && p.phase !== 'Turning it into pictures') return phase(p.phase);
      return null;
    }
  };
}

function slug(text) {
  return (text || 'clip').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'clip';
}

// Say what is still missing before a clip can be made, in plain words.
// items: [{ name, state: 'missing' | 'downloading' | 'failed', percent, reason }]
function missingMessage(items) {
  const list = a => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
  const out = [];
  const missing = items.filter(i => i.state === 'missing').map(i => i.name);
  const busy = items.filter(i => i.state === 'downloading').map(i => i.percent ? `${i.name} (${i.percent}%)` : i.name);
  if (missing.length) out.push(`Still to download: ${list(missing)}.\nOpen the Setup tab and press Download beside ${missing.length > 1 ? 'each one' : 'it'}.`);
  if (busy.length) out.push(`Still downloading: ${list(busy)}.`);
  for (const i of items.filter(x => x.state === 'failed')) out.push(`The download of ${i.name} didn't finish. ${i.reason}\nOpen the Setup tab to try it again.`);
  out.push('Once every needed file has a green tick on Setup, press Make the clip again.');
  return out.join('\n\n');
}

// What to say when a clip runs out of memory. stage is how far the engine got.
function memoryMessage(stage, lowMem, is14) {
  const where = { reading: ' while reading your prompt and pictures', frames: ' while making the frames', pictures: ' while turning the frames into pictures' }[stage] || '';
  const tips = lowMem ? [] : ['Tick Low-memory mode under Advanced.'];
  tips.push('Close your browser, Steam and other big programs.');
  if (stage === 'reading') tips.push('On Setup, set Text reader size to Small and download it.');
  if (is14) {
    tips.push('Make the clip shorter, for example 1 second.', 'Set Size to Draft 288p.');
    if (stage === 'frames') tips.push('On Setup, set 14B size to a smaller one and download both parts. Q2_K is the smallest, but it looks blotchy.');
  } else if (stage !== 'reading') {
    tips.push('Make the clip shorter, for example 1 second.', 'Set Size to 480p. Avoid 360p, which garbles the picture.', 'Under Advanced, set Max piece length to 3 s.');
    if (stage === 'pictures') tips.push('Under Advanced, keep the Decoder on Tiny.');
    else tips.push('On Setup, set Model size to Small and download it.');
  }
  return `It ran out of memory${where}. Try these, in order:\n${tips.map((t, i) => `${i + 1}. ${t}`).join('\n')}`;
}

const TWPlanExports = {
  memoryMessage, flattenOnWhite, shownFrame, ANIMATION_STYLE, ANIMATION_NEGATIVE,
  missingMessage,
  plainText, readTimings, planTimed, planClip, HOLD, LAND, ENDS,
  MAX_SECONDS, schedule14, framesFor, secondsFor, planPieces, pickSize, tierOf, wholeOf, coverCrop,
  buildArgs, parseProgress, trackRun, splitArgs, slug, DEFAULT_NEGATIVE, QUALITY, SIZES
};
if (typeof module !== 'undefined' && module.exports) module.exports = TWPlanExports;
else window.TWPlan = TWPlanExports;
