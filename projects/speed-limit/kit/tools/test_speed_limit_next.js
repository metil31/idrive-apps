'use strict';
// The next limit ahead: found on the real pack by driving towards a mapped change, and drawn over a stand-in cluster-render.
const assert = require('assert');
const path = require('path');
const { EventEmitter } = require('events');
const APP = path.join(__dirname, '../../apps/speed_limit');
const Module = require('module'), load = Module._load;
Module._load = function (r, parent, main) { return load.call(this, r.startsWith('./kit/') ? path.join(__dirname, '../runtime', r.slice(6)) : r, parent, main); };
const { LimitPack, groundScale } = require(path.join(APP, 'limitpack'));
const { limitOf } = require(path.join(APP, 'matcher'));
const { Ahead, metresText } = require(path.join(APP, 'ahead'));
const { nextFrame, geometry } = require(path.join(APP, 'next-sign'));
const { Outputs } = require(path.join(APP, 'outputs'));

assert.deepStrictEqual([300, 274, 226, 99, 44, 12].map(metresText), ['300 m', '250 m', '250 m', '100 m', '40 m', '10 m']);

// a tagged 90 > 50 somewhere in the pack: along the piece before it the distance only falls, the limit stays
const pack = LimitPack.open(path.join(APP, 'romania.pack'));
let drives = 0;
for (let i = 0; i < pack.count && drives < 25; i += 101) {
    const P = pack.piece(i), L = limitOf(P, 1);
    if (P.cls > 4 || L.limit !== 90) continue;
    const pts = pack.points(i, P), gs = groundScale(pts[1]);
    const ahead = new Ahead(pack, {}), road = { state: 'match', piece: i, way: P.way, dir: 1, flags: P.flags, limit: 90 };
    if (!ahead._walk(P, 1, 90)) continue;
    let last = Infinity, shown = 0;
    for (let k = 2; k < pts.length; k += 2) for (let u = 0; u < 1; u += 0.1) {
        const fix = { x: pts[k - 2] + (pts[k] - pts[k - 2]) * u, y: pts[k - 1] + (pts[k + 1] - pts[k - 1]) * u };
        const n = ahead.update(fix, road);
        if (!n) continue;
        shown++;
        assert.ok(n.limit !== 90 && n.metres <= 300 && n.metres >= 15 && n.metres <= last + 0.5 / gs, 'the distance falls');
        last = n.metres;
    }
    if (shown) drives++;
    assert.strictEqual(ahead.update({ x: pts[0], y: pts[1] }, Object.assign({}, road, { state: 'hold' })), null, 'nothing without a sure road');
}
assert.strictEqual(drives, 25);
pack.close();

// the picture: the label on the free side, opaque pixels, twice the size on screen
for (const left of [false, true]) {
    const f = nextFrame({ limit: 80, text: '300 m' }, 88, left), g = geometry(88, left);
    assert.strictEqual(f.px.length, g.w * 2 * g.d * 2 * 4);
    assert.ok(f.dy < 0 && (left ? f.dx < 0 : f.dx > 0));
    assert.strictEqual(geometry(88, left).w, f.w);
}

// its own layer: under the sign, the sign's own place and pixels untouched, hidden with it
const values = { show: 'both', hudSize: 88, hudX: 0, hudY: 0, clusterSize: 110, clusterX: 0, clusterY: 0 };
const out = new Outputs('t', null, { get: (k) => values[k] }, { showMs: 0 });
const calls = [], layers = {};
let ref = 0;
out.cr = Object.assign(new EventEmitter(), { ready: true,
    image(o) { layers[++ref] = Object.assign({}, o); calls.push(['image', ref]); return ref; },
    set(r, o) { Object.assign(layers[r], o); }, pixels(r) { calls.push(['pixels', r]); }, drop(r) { delete layers[r]; } });
out.panelAvailable = true;
out.update({ limit: 100 }, 1);
const sign = out.layers.hud, place = JSON.stringify(sign.place);
calls.length = 0;
out.update({ limit: 100, next: { limit: 80, text: '300 m' } }, 2);
const next = layers[out.layers.hudNext.ref];
assert.strictEqual(out.layers.hud, sign);
assert.strictEqual(JSON.stringify(sign.place), place);
assert.ok(!calls.some((c) => c[1] === sign.ref), 'the sign is not sent again');
assert.ok(next.z < layers[sign.ref].z && next.class === 'alert' && next.y + next.h > sign.place.y && next.y < sign.place.y);
assert.strictEqual(layers[out.layers.panelNext.ref].class, 'overlay');
calls.length = 0;
out.update({ limit: 100, next: { limit: 80, text: '300 m' } }, 3);
assert.strictEqual(calls.length, 0, 'no pixels while the picture is the same');
out.update({ limit: 100, next: { limit: 80, text: '300 m' }, camera: '200 m' }, 4);
assert.strictEqual(next.visible, 0, 'a camera ahead takes its place');
values.hudX = 580;
out.update({ limit: 100, next: { limit: 80, text: '300 m' } }, 5);
const edge = layers[out.layers.hudNext.ref];
assert.ok(edge.visible === 1 && edge.x + edge.w <= 800 && edge.x < out.layers.hud.place.x, 'at the right edge the label is on the left');
values.hudY = -250;
out.update({ limit: 100, next: { limit: 80, text: '300 m' } }, 6);
assert.strictEqual(layers[out.layers.hudNext.ref].visible, 0, 'no room above: not shown');
out.update(null, 7);
assert.strictEqual(layers[out.layers.panelNext.ref].visible, 0);
console.log('Next limit: distance, sign, layer, camera and edges verified');
