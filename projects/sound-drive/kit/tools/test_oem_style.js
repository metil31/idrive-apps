'use strict';

// The shared label and the fading client.
const assert = require('assert');
const { ScaledCanvas } = require('../runtime/canvas');
const { labelCard, labelText, labelWidth } = require('../runtime/oem-label');
const { withFade, FADE_MS } = require('../runtime/fade-render');

const cv = new ScaledCanvas(120, 40, 2).clear();
labelCard(cv, 10, 4, 100, 32);
const at = (x, y) => Array.from(cv.canvas.d.subarray((y * cv.canvas.w + x) * 4, (y * cv.canvas.w + x) * 4 + 4));
assert.deepStrictEqual(at(21, 40), [20, 22, 23, 236], 'square and dark');
assert.ok(at(120, 8)[0] > 90 && at(21, 8)[0] < 60, 'the line fades out at the ends');
labelText(cv, '12 min', 60, 26, 18);
assert.ok(labelWidth(cv, '12 min', 18) > 20);

const fonts = require('../runtime/fonts');
for (const text of [' min', '  ·  ', ' km', ' h ']) for (const size of [18, 36, 54, 72, 100]) {
    const font = fonts.get('light', size, text);
    assert(Array.from(text).every(ch => font.glyphs[ch.codePointAt(0)]), text + ' at ' + size + ' has every character');
}

let now = 0, tick = null;
const clock = { now: () => now, every: fn => { tick = fn; return 1; }, clear: () => { tick = null; } };
const run = ms => { for (let t = 0; t < ms && tick; t += 40) { now += 40; tick(); } };
class Client {
    constructor() { this.calls = []; this.next = 1; }
    image(o) { this.calls.push(['image', o]); return this.next++; }
    pixels() { this.calls.push(['pixels']); return true; }
    set(ref, o) { this.calls.push(['set', ref, o.opacity]); }
    drop(ref) { this.calls.push(['drop', ref]); }
    close() { this.calls.push(['close']); }
}
const c = new (withFade(Client, clock))('x');
const ref = c.image({ x: 1, fps: 2 });
assert.deepStrictEqual([c.calls[0][1].opacity, c.calls[0][1].fps], [0, 20]);
assert.strictEqual(tick, null, 'waits for its first picture');
c.pixels(ref, null, 1);
run(FADE_MS + 80);
assert.deepStrictEqual(c.calls[c.calls.length - 1], ['set', ref, 1]);
assert.strictEqual(tick, null, 'no timer once it is in');
c.pulse(ref);
run(2000);
const levels = c.calls.filter(call => call[0] === 'set').map(call => call[2]);
assert.ok(Math.min(...levels.slice(10)) < 0.4 && levels[levels.length - 1] === 1 && tick === null);
c.drop(ref);
assert.notStrictEqual(c.calls[c.calls.length - 1][0], 'drop');
run(400);
assert.deepStrictEqual(c.calls[c.calls.length - 1], ['drop', ref]);
const second = c.image({});
c.pixels(second);
run(400);
c.close();
assert.notStrictEqual(c.calls[c.calls.length - 1][0], 'close');
run(400);
assert.deepStrictEqual(c.calls.slice(-2), [['drop', second], ['close']]);
const empty = new (withFade(Client, clock))('y');
empty.close();
assert.deepStrictEqual(empty.calls, [['close']], 'nothing to fade: closed at once');
console.log('Label style, fades and pulse pass');
