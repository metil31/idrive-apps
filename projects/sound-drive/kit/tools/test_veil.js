'use strict';
// Between two layouts: the panel's layers go out together and come back in their new place, whatever the app does meanwhile.
const assert = require('assert');
const { withVeil, RISE, OUT_MS, IN_MS } = require('../runtime/veil');
const { withFade } = require('../runtime/fade-render');

class Base {
    constructor() { this.now = new Map(); this.next = 1; this.dropped = []; this.closed = false; }
    image(options) { this.now.set(this.next, Object.assign({ opacity: 1 }, options)); return this.next++; }
    set(ref, fields) { Object.assign(this.now.get(ref) || {}, fields); }
    pixels() { return true; }
    drop(ref) { this.now.delete(ref); this.dropped.push(ref); }
    close() { this.closed = true; }
}
let time = 0;
const timers = new Set();
const clock = { now: () => time, every: (fn, ms) => { const timer = { fn, ms, at: time + ms }; timers.add(timer); return timer; }, clear: timer => timers.delete(timer) };
const run = ms => { for (const end = time + ms; time < end;) { time += 10; for (const timer of [...timers]) if (timers.has(timer) && time >= timer.at) { timer.at = time + timer.ms; timer.fn(); } } };

let client = new (withVeil(Base, clock))();
const hud = client.image({ target: 'hud', x: 1, y: 2 }), sign = client.image({ target: 'panel', x: 10, y: 100, opacity: 0.8 });
client.veil(true); client.veil(true);
run(120);
const half = client.now.get(sign);
assert.ok(half.opacity > 0.1 && half.opacity < 0.7 && half.y === 100, 'goes out where it is');
run(OUT_MS);
assert.deepStrictEqual([client.now.get(sign).opacity, client.now.get(hud).opacity, client.veiled(sign), timers.size], [0, 1, true, 0]);
client.set(sign, { x: 300, y: 500 });
client.set(sign, { opacity: 1 });
assert.strictEqual(client.now.get(sign).opacity, 0, 'what the app sets meanwhile stays unseen');
const late = client.image({ target: 'panel', x: 5, y: 50 });
assert.strictEqual(client.now.get(late).opacity, 0);
client.veil(false);
run(80);
assert.ok(client.now.get(sign).y > 500 && client.now.get(sign).y <= 500 + RISE && client.now.get(sign).opacity < 0.5);
run(IN_MS);
assert.deepStrictEqual([client.now.get(sign), client.now.get(late).y, client.now.get(late).opacity, timers.size], [{ target: 'panel', x: 300, y: 500, opacity: 1 }, 50, 1, 0]);
client.veil(true); run(80); client.veil(false); run(400);
assert.strictEqual(client.now.get(sign).opacity, 1, 'turned back half way');
client.veil(true); client.close();
assert.deepStrictEqual([timers.size, client.closed], [0, true]);

// with the fading client: a layer dropped while it is out never shows again
const Fading = withFade(Base, clock);
client = new Fading();
const old = client.image({ target: 'panel', x: 0, y: 0 });
client.pixels(old); run(400);
assert.strictEqual(client.now.get(old).opacity, 1);
client.veil(true); run(400);
client.veil(false);
client.drop(old);
assert.deepStrictEqual(client.dropped, [old]);
const fresh = client.image({ target: 'panel', x: 9, y: 90 });
client.pixels(fresh); run(700);
assert.deepStrictEqual([client.now.get(fresh).opacity, client.now.get(fresh).y, timers.size], [1, 90, 0]);
console.log('Veil: out together, moved unseen, back in place pass');
