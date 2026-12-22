'use strict';
// No overtaking (the file, the stretches on the real pack, its layer) and priority signs beyond the way the car is on.
const assert = require('assert');
const path = require('path');
const { EventEmitter } = require('events');
const APP = path.join(__dirname, '../../apps/speed_limit');
const Module = require('module'), load = Module._load;
Module._load = function (r, parent, main) { return load.call(this, r.startsWith('./kit/') ? path.join(__dirname, '../runtime', r.slice(6)) : r, parent, main); };
const { LimitPack, F } = require(path.join(APP, 'limitpack'));
const { NoOvertaking } = require(path.join(APP, 'no-overtaking'));
const { Junctions } = require(path.join(APP, 'junctions'));
const { Ahead } = require(path.join(APP, 'ahead'));
const { passFrame, passSize } = require(path.join(APP, 'pass-sign'));
const { Outputs } = require(path.join(APP, 'outputs'));

// the file: sorted, on pieces of this pack, inside their length, one-way pieces only the way they run
const pack = LimitPack.open(path.join(APP, 'romania.pack'));
const n = new NoOvertaking(NoOvertaking.read(path.join(APP, 'no-overtaking.pack')));
assert.ok(n.count > 10000 && n.data.length === 12 + n.count * 8);
for (let i = 0, last = -1; i < n.count; i++) {
    const key = n.data.readUInt32LE(12 + i * 8), from = n.data.readUInt16LE(16 + i * 8), to = n.data.readUInt16LE(18 + i * 8);
    assert.ok(key >= last && key >> 1 < pack.count && from <= to); last = key;
    const P = pack.piece(key >> 1);
    assert.ok(!(key & 1) || !(P.flags & F.ONEWAY));
}
const line = { points: () => [0, 0, 100, 0], near: () => [], piece: () => ({}) };
const data = Buffer.alloc(28);
data.write('SLNO', 0, 'latin1'); data.writeUInt16LE(1, 4); data.writeUInt32LE(2, 8);
[[10, 20, 60], [15, 0, 100]].forEach((r, i) => { data.writeUInt32LE(r[0], 12 + i * 8); data.writeUInt16LE(r[1], 16 + i * 8); data.writeUInt16LE(r[2], 18 + i * 8); });
const small = new NoOvertaking(data), at = (x, o) => small.update(line, { x, y: 0 }, Object.assign({ state: 'match', piece: 5, dir: 1 }, o));
assert.deepStrictEqual([at(10), at(25), at(35), at(65), at(40), at(45)], [false, false, true, false, false, true]);
assert.ok(!at(45, { dir: -1 }) && !at(45, { dir: -1 }), 'only for the direction the sign is for');
assert.ok(!at(45, { piece: 7 }) && !at(45, { state: 'hold' }));
assert.ok(!small.update(line, null, null));
assert.throws(() => new NoOvertaking(Buffer.alloc(20)));

// a give way sign on the short last way before a junction is announced from the way before it
const ways = { 0: { id: 0, way: 1, cls: 6, flags: 0 }, 1: { id: 1, way: 2, cls: 6, flags: 0 } };
const geometry = { 0: [0, 0, 100, 0], 1: [100, 0, 115, 0] };
const two = { piece: (id) => ways[id], points: (id) => geometry[id], near: () => [0, 1], chain: (ids) => ids };
const j = new Junctions(two, [[2, 1, 'yield', 112, 0]], new Ahead(two, {}));
const road = { state: 'match', way: 1, piece: 0, dir: 1, junctionMatch: true };
assert.strictEqual(j.update({ x: 20, y: 0 }, road), null, 'further than 90 m');
j.update({ x: 50, y: 0 }, road);
assert.deepStrictEqual(j.update({ x: 57, y: 0 }, road), { kind: 'yield', metres: 55 });
assert.deepStrictEqual(j.update({ x: 102, y: 0 }, Object.assign({}, road, { way: 2, piece: 1 })), { kind: 'yield', metres: 10 }, 'the same sign goes on');
j.update({ x: 50, y: 0 }, Object.assign({}, road, { dir: -1 }));
assert.strictEqual(j.update({ x: 50, y: 0 }, Object.assign({}, road, { dir: -1 })), null);
pack.close();

// its layer: under the speed sign on the HUD, beside it on the cluster; which is not sent again; gone with it and while a priority sign shows
assert.strictEqual(passFrame(74).px.length, 74 * 2 * 74 * 2 * 4);
const values = { show: 'both', hudSize: 88, hudX: 0, hudY: 0, clusterSize: 110, clusterX: 0, clusterY: 0, junctionHud: true, junctionCluster: true };
const out = new Outputs('t', null, { get: (k) => values[k] }, { showMs: 0 }), layers = {}, calls = [];
let ref = 0;
out.cr = Object.assign(new EventEmitter(), { ready: true,
    image(o) { layers[++ref] = Object.assign({}, o); return ref; },
    set(r, o) { Object.assign(layers[r], o); }, pixels(r) { calls.push(r); }, drop(r) { delete layers[r]; } });
out.panelAvailable = true;
out.update({ limit: 50 }, 1);
const sign = out.layers.hud;
calls.length = 0;
out.update({ limit: 50, noOvertaking: true }, 2);
const pass = layers[out.layers.hudPass.ref], place = sign.place;
assert.ok(calls.indexOf(sign.ref) < 0 && calls.length === 2);
assert.ok(pass.class === 'alert' && pass.y > place.y + place.h && pass.w === passSize(88) && Math.abs(pass.x + pass.w / 2 - place.x - place.w / 2) <= 1);
assert.strictEqual(layers[out.layers.panelPass.ref].class, 'overlay');
calls.length = 0;
out.update({ limit: 50, noOvertaking: true, camera: '200 m' }, 3);
const cluster = layers[out.layers.panelPass.ref], camera = layers[out.layers.panel.ref];
const level = (a, b) => Math.abs(a.y + a.h / 2 - b.y - b.h / 2) <= 1;
assert.ok(cluster.visible === 1 && level(cluster, camera) && cluster.x >= camera.x + camera.w, 'beside the disc, clear of the camera pill on its left');
values.clusterX = 1049;
out.update({ limit: 50, noOvertaking: true }, 3);
const edge = layers[out.layers.panel.ref];
assert.ok(cluster.visible === 1 && level(cluster, edge) && cluster.x + cluster.w <= edge.x, 'at the right edge: on the left');
values.clusterX = 0;
values.hudY = 140;
out.update({ limit: 50, noOvertaking: true }, 4);
assert.ok(pass.visible === 1 && pass.y + pass.h < out.layers.hud.place.y, 'no room below: above');
out.update({ limit: 50, noOvertaking: true, next: { limit: 30, text: '100 m' } }, 5);
assert.strictEqual(pass.visible, 0, 'the next limit keeps its place above');
values.hudY = 0;
out.update({ limit: 50, noOvertaking: true }, 6);
assert.strictEqual(pass.visible, 1);
out.junction = { kind: 'yield', metres: 40 }; out.fade = { from: 1, to: 1, at: 0 };
out._apply(1000);
assert.strictEqual(pass.visible, 0, 'a priority sign takes over');
out.junction = out.fade = null;
out.update({ limit: 50 }, 7);
assert.strictEqual(pass.visible, 0);

// where the stretch ends: struck through in grey, then gone; plain again the next time
calls.length = 0;
out.update({ limit: 50, noOvertaking: true }, 10);
const passRef = out.layers.hudPass.ref, passCalls = () => calls.filter((r) => r === passRef).length;
out.update({ limit: 50, passEndAt: 1000 }, 1000);
assert.strictEqual(pass.visible, 1, 'it stays to be struck through');
const drawn = passCalls();
out._apply(1400); out._apply(1500); out._apply(1900); out._apply(2500);
assert.strictEqual(passCalls(), drawn + 3, 'drawn while it changes, then left alone');
out._apply(3700);
assert.strictEqual(pass.visible, 0);
out.update({ limit: 50, noOvertaking: true }, 4000);
assert.ok(pass.visible === 1 && out.layers.hudPass.key === 'plain');
out.update({ limit: 50 }, 4100);
assert.strictEqual(pass.visible, 0, 'without a sure end it just goes');
clearTimeout(out.endTimer);
const reds = (px) => { let count = 0; for (let i = 0; i < px.length; i += 4) if (px[i] > 150 && px[i + 1] < 60 && px[i + 3] > 200) count++; return count; };
assert.ok(reds(passFrame(74).px) > 1000 && reds(passFrame(74, 700).px) === 0);

// coming and going: in from nothing, out before it is hidden, at once when it only changes size
async function fades() {
    const seen = {}, log = [];
    let id = 0;
    const o = new Outputs('t', null, { get: (k) => values[k] }, { showMs: 80 });
    o.cr = Object.assign(new EventEmitter(), { ready: true,
        image(q) { seen[++id] = Object.assign({}, q); return id; },
        set(r, q) { Object.assign(seen[r], q); log.push([r, q]); }, pixels() {}, drop(r) { delete seen[r]; } });
    o.panelAvailable = true;
    const wait = (ms) => new Promise((done) => setTimeout(done, ms));
    o.update({ limit: 50, noOvertaking: true });
    const hud = seen[o.layers.hud.ref], sign = seen[o.layers.hudPass.ref];
    assert.strictEqual(hud.opacity, 0);
    await wait(250);
    assert.ok(hud.opacity === 1 && sign.opacity === 1 && o.showTimer === null, 'in, and no timer left');
    o.update({ limit: 50 });
    assert.strictEqual(sign.visible, 1, 'still there while it fades');
    await wait(250);
    assert.ok(sign.visible === 0 && hud.opacity === 1 && hud.visible === 1);
    o.update({ limit: 50, noOvertaking: true });
    assert.strictEqual(sign.visible, 1);
    await wait(250);
    assert.strictEqual(sign.opacity, 1);
    o.update({ limit: 50, camera: '300 m' });
    assert.strictEqual(seen[o.layers.hud.ref].opacity, 1, 'the camera label does not blink the sign');
    clearInterval(o.showTimer);
}
fades().then(() => console.log('Signs fade in and out'), (e) => { console.error(e); process.exitCode = 1; });
console.log('No overtaking and priority signs beyond the way: verified');
