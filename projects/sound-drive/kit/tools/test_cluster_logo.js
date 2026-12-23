'use strict';

// Test the new overlay against a renderer and SOME/IP stand-in.
const assert = require('assert');
const EventEmitter = require('events');
const Module = require('module');
const path = require('path');
const appDir = path.resolve(__dirname, '../../apps/cluster_logo');
const runtimeDir = path.resolve(__dirname, '../runtime');
const spec = require(path.join(appDir, 'app.json'));

class Renderer extends EventEmitter {
    constructor() {
        super();
        this.calls = []; this.decor = []; this.shine = []; this.snow = 0; this.decorDrops = 0;
        this.glow = []; this.streak = []; this.levels = []; this.gone = []; this.runs = 0;
        Renderer.clients.push(this);
    }
    connect() {
        this.targets = 'panel:1920x720,map:1088x480';
        this.ready = true;
        this.emit('ready');
    }
    image(args) {
        if (args.z === 14) { this.decor.push(args); return 2; }
        if (args.z === 13) { this.glow.push(args); return 3; }
        if (args.z === 11) { this.streak.push(args); return 4; }
        this.calls.push(['image', args]); return 1;
    }
    pixels(ref, dirty, bytes) {
        if (ref === 2) this.snow++;
        else if (ref === 3) this.glowBytes = Buffer.from(bytes);
        else if (ref === 4) this.runs++;
        else if (dirty) this.shine.push([dirty[0], Buffer.from(bytes)]);
        else this.calls.push(['pixels', bytes.length]);
        return true;
    }
    set(ref, rect) { if (ref === 3) { this.levels.push(rect.opacity); return; } if (ref === 4) return; this.calls.push(['set', rect]); }
    drop(ref) { if (ref === 2) this.decorDrops++; else if (ref > 2) this.gone.push(ref); else this.calls.push(['drop']); }
    close() { this.calls.push(['close']); this.ready = false; }
}
Renderer.clients = [];

const original = Module._load;
let implementation;
let badge;
let overlay;
try {
    Module._load = function (request, parent, isMain) {
        if (parent && path.dirname(parent.filename) === appDir) {
            if (request === './kit/mgu') return { run: value => { implementation = value; } };
            if (request === './kit/fade-render') return { withFade: Client => Client };
            if (request === './cluster_render_client') return { ClusterRender: Renderer };
            if (request.startsWith('./kit/')) return require(path.join(runtimeDir, request.slice(6)));
        }
        return original.call(this, request, parent, isMain);
    };
    require(path.join(appDir, 'main'));
    badge = require(path.join(appDir, 'badge'));
    overlay = require(path.join(appDir, 'badge-overlay'));
} finally {
    Module._load = original;
}

const models = [].concat(...spec.screens[0].items.filter(row => row[1].startsWith('CL_MODEL')).map(row => row[3].slice(1)));
assert.strictEqual(models.length, new Set(models).size);
assert.strictEqual(models.length, 73);
for (const removed of ['M3 CRT', 'XM 50e', 'XM Label', 'XM Label Red']) assert(!models.includes(removed));
assert(!models.some(name => / (?:CS|CSL|Competition|GTS)$/.test(name)));
for (const [, id, , labels] of spec.screens[0].items.filter(row => row[1].startsWith('CL_MODEL'))) {
    assert.deepStrictEqual(spec.config.menuRomanian[id][1].slice(1), labels.slice(1));
}
for (const model of ['M', 'M40i', 'X3 M', 'M40e', 'Mișu', 'M50', 'M60']) assert(models.includes(model));
for (const model of models) {
    const art = badge.plan(model);
    const raster = badge.draw(art);
    assert(raster.w <= 1920 && raster.h <= 720, model + ' must fit one texture');
    assert.strictEqual(raster.d[3], 0, model + ' must have a transparent background');
    assert(raster.d.some((value, index) => index % 4 === 3 && value === 255), model + ' must produce a visible emblem');
}

const misu = badge.draw(badge.plan('Mișu'));
assert(misu.d.subarray(Math.floor(misu.h * 0.83) * misu.w * 4).some((value, index) => index % 4 === 3 && value > 0),
    'the comma below ș remains visible under the cap-height badge');
assert.strictEqual(badge.plan('M').scale, 4, 'the standalone M has a 4× master texture');

const m340i = badge.plan('M340i');
const card = overlay.drawOverlay(badge.draw(m340i), Math.round(m340i.width * 30 / m340i.height), 30);
const pad = overlay.overlayPadding(30);
const alpha = (x, y) => card.d[(y * card.w + x) * 4 + 3];
assert.strictEqual(alpha(0, 0), 0);
assert(alpha(Math.floor(card.w / 2), pad - 1) >= 180, 'the map darkens immediately above the badge');
assert(alpha(Math.floor(card.w / 2), pad - 20) < 70, 'the shadow feathers out into the map');

// the hat stays inside the margin above every badge and changes nothing else; the darker tones only darken the silver
for (const model of models) {
    const art = badge.plan(model), hat = overlay.hatFor(art, 30), w = Math.round(art.width * 30 / art.height);
    assert(hat.x > 0 && hat.x + hat.image.w < w + pad && hat.y + pad >= 0 && hat.y < 0 && hat.y + hat.image.h < 15, model + ': the hat sits on top');
}
const width = Math.round(m340i.width * 30 / m340i.height);
const hatted = overlay.drawOverlay(badge.draw(m340i), width, 30, overlay.hatFor(m340i, 30));
assert.deepStrictEqual([hatted.w, hatted.h], [card.w, card.h]);
const foot = (pad + 24) * card.w * 4;
assert(hatted.d.subarray(foot).every((value, index) => Math.abs(value - card.d[foot + index]) <= 1), 'the badge below the hat is unchanged');
const levels = ['light', 'medium', 'dark'].map(tone => {
    const { d } = badge.draw(m340i, tone);
    let grey = 0, colour = 0;
    for (let i = 0; i < d.length; i += 4) {
        if (Math.abs(d[i] - d[i + 2]) < 12) grey += d[i]; else colour += d[i] + d[i + 2];
    }
    return [grey, colour];
});
assert(levels[0][0] > levels[1][0] && levels[1][0] > levels[2][0]);
assert(Math.abs(levels[0][1] / levels[2][1] - 1) < 0.02, 'the stripes keep their colours');

const { Decor, pack } = require(path.join(appDir, 'decor'));
const scene = new Decor(200, 40, { snow: true, lights: 'mixed', hat: { left: 40, right: 100 }, random: () => 0.5 });
const ink = (canvas, x0, y0, x1, y1) => {
    let sum = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += canvas.d[((y - scene.box.y) * canvas.w + x - scene.box.x) * 4 + 3];
    return sum;
};
// what is sent adds up to the whole picture, standing, at speed, while indicating, in the red light and back
let mirror = null, sent = 0, shifts = [];
for (let step = 0; step < 240; step++) {
    const ms = step * 100, kmh = step < 60 ? 0 : step < 140 ? 130 : 20, signal = step > 180 && step < 210 ? { direction: 'left', phase: ms % 800 } : null;
    const { canvas, areas } = scene.frame(ms, { kmh, signal, light: step > 100 && step < 160 ? 0.8 : 0, tint: () => [35, 110, 255] });
    if (!areas) mirror = Buffer.from(canvas.d);
    else {
        const bytes = pack(canvas, areas);
        let from = 0;
        assert.ok(areas.length <= 14);
        for (const { x, y, w, h } of areas) {
            assert.ok(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= canvas.w && y + h <= canvas.h);
            for (let row = y; row < y + h; row++, from += w * 4) bytes.copy(mirror, (row * canvas.w + x) * 4, from, from + w * 4);
        }
        assert.strictEqual(from, bytes.length);
        sent += bytes.length;
    }
    assert.ok(mirror.equals(Buffer.from(canvas.d.buffer)), 'the display has the same picture, step ' + step);
    assert.strictEqual(ink(canvas, 0, 2, 200, 38), 0, 'nothing falls over the letters');
    assert.strictEqual(ink(canvas, 44, -30, 96, 0), 0, 'nor over the hat');
    assert.ok(ink(canvas, 0, 42, 200, 60) > 0, 'the lights hang under them');
    shifts.push(scene.flakes[0].x);
}
assert.ok(sent / 239 < mirror.length * 0.35, 'only a part of it is sent: ' + Math.round(sent / 239) + ' of ' + mirror.length);
assert.strictEqual(shifts[30], shifts[0], 'it falls straight down standing still');
assert.ok(shifts[100] !== shifts[99] && scene.wind < 0.3, 'and drives by on the move');
// the string sways in the wind, sent whole only then, and hangs as before once it is over
const wired = new Decor(200, 40, { snow: false, lights: 'mixed', hat: null, random: () => 0.5 }), at = (ms, kmh) => wired.frame(ms, { kmh });
const rest = Buffer.from(at(0, 0).canvas.d);
let swayed = 0;
for (let ms = 100; ms <= 8000; ms += 100) { const { areas } = at(ms, 120); if (areas.some(area => area.w > 200)) swayed++; }
assert.ok(swayed > 25 && swayed < 45 && !rest.equals(Buffer.from(wired.canvas.d.buffer)), 'about five times a second: ' + swayed);
for (let ms = 8100; ms <= 16000; ms += 100) at(ms, 0);
assert.ok(rest.equals(Buffer.from(wired.canvas.d.buffer)), 'the string hangs still again');
// snow blows off the letters on setting off, after a real stop only
const { topEdge } = require(path.join(appDir, 'decor'));
const plate = { w: 200, h: 40, d: Buffer.alloc(200 * 40 * 4, 255) }, edge = topEdge(plate);
assert.ok(edge.length === 198 && edge.every(([, y]) => y === 0));
const parked = new Decor(200, 40, { snow: true, lights: '', hat: { left: 40, right: 100 }, edge });
for (let ms = 0; ms < 5000; ms += 100) parked.frame(ms, { kmh: 0 });
parked.frame(5000, { kmh: 10 });
assert.strictEqual(parked.specks.length, 0, 'not in a queue');
for (let ms = 5100; ms < 16000; ms += 100) parked.frame(ms, { kmh: 0 });
let flying = 0;
for (let ms = 16000; ms < 19000; ms += 100) { const { canvas } = parked.frame(ms, { kmh: 20 }); flying = Math.max(flying, parked.specks.length); assert.strictEqual(ink(canvas, 0, 2, 200, 38) + ink(canvas, 44, -30, 96, 0), 0); }
assert.ok(flying > 20 && parked.specks.length === 0, 'and it ends');
// the streaks are longer the faster the car goes
const { drawStreaks, streakBox } = require(path.join(appDir, 'boost'));
const reach = pace => { const c = drawStreaks(40, 0.3, 1, pace); for (let x = 0; x < c.w; x++) for (let y = 0; y < c.h; y++) if (c.d[(y * c.w + x) * 4 + 3] > 40) return -streakBox(40).x - x; return 0; };
assert.ok(reach(0) < 40 && reach(0.5) > reach(0) + 15 && reach(1) > reach(0.5) + 15, [0, 0.5, 1].map(reach).join());
// one lamp flickers now and then
const calm = new Decor(200, 40, { snow: false, lights: 'warm', hat: null, random: () => 0.5 });
let gaps = 0;
for (let ms = 0; ms < 70000; ms += 50) { calm.frame(ms); if (calm.shown[4] === '255,196,110:0' && calm.shown[2] !== '255,196,110:0') gaps++; }
assert.ok(gaps > 2 && gaps < 8, 'the same lamp out while its neighbours burn: ' + gaps);

// snow lies on the upward edges, inside the letters too, and leaves the hat's place free
const { snowCap } = require(path.join(appDir, 'snow-cap'));
const m40e = badge.plan('M40e'), capWidth = Math.round(m40e.width * 56 / m40e.height), unit = 56 / m40e.height;
const place = { left: (m40e.hatX - 48) * unit, right: (m40e.hatX + 50) * unit };
const cap = snowCap(badge.draw(m40e, 'medium'), capWidth, 56, place);
const lying = (x0, x1, y0, y1) => {
    let count = 0;
    for (let y = y0; y < y1; y++) for (let x = Math.floor(x0); x < x1; x++) if (cap.image.d[((y - cap.y) * cap.image.w + x) * 4 + 3] > 128) count++;
    return count;
};
assert.ok(cap.y < 0 && cap.image.w === capWidth);
assert.ok(lying(0, capWidth, -9, 6) > 200 && lying(0, capWidth, 12, 50) > 40);
assert.strictEqual(lying(place.left + 2, place.right - 2, -9, 6), 0);
assert.strictEqual(lying(0, capWidth, 54, 56), 0, 'nothing hangs under the letters');
// the badge builds itself up: what is sent adds up to its picture, the stripes come before the letters
const { buildUp, BUILD_MS } = require(path.join(appDir, 'build-up'));
for (const name of ['M40e', 'X3 M', 'Mișu', 'MHT Smecheroasa']) {
    const made = badge.plan(name), wide = Math.round(made.width * 40 / made.height), letters = overlay.downsample(badge.draw(made, 'medium'), wide, 40);
    const picture = overlay.drawOverlay(null, wide, 40, null, letters), next = buildUp(picture, letters, overlay.overlayPadding(40));
    const mirror = Buffer.alloc(picture.d.length);
    let bytesSent = 0, frames = 0, early = null;
    for (let ms = 0; ; ms += 50) {
        const { area, bytes, done } = next(ms);
        assert.ok(area.x >= 0 && area.w > 0 && area.x + area.w <= picture.w && bytes.length === area.w * area.h * 4);
        for (let y = 0; y < area.h; y++) bytes.copy(mirror, (y * picture.w + area.x) * 4, y * area.w * 4, (y + 1) * area.w * 4);
        bytesSent += bytes.length; frames++;
        if (ms === 400) early = Buffer.from(mirror);
        if (done) { assert.ok(ms >= BUILD_MS); break; }
    }
    assert.ok(mirror.equals(Buffer.from(picture.d.buffer, picture.d.byteOffset, picture.d.byteLength)), name + ' ends as its own picture');
    assert.ok(bytesSent < picture.d.length * frames * 0.7, name + ': only the columns that change');
    if (name === 'M40e') {
        let stripes = 0, rest = 0;
        for (let x = 0; x < wide; x++) { const at = ((20 + overlay.overlayPadding(40)) * picture.w + overlay.overlayPadding(40) + x) * 4; if (early[at + 3] > 150) x < 80 ? stripes++ : rest++; }
        assert.ok(stripes > 25 && rest === 0, [stripes, rest].join());
    }
}
// the glow catches fire from the stripes to the right, and goes back from the right end to the left
const { drawGlow, glowOnTheWay } = require(path.join(appDir, 'boost'));
const lit = drawGlow(overlay.downsample(badge.draw(m40e, 'medium'), capWidth, 56), null);
const half = (bytes, right) => {
    let sum = 0;
    for (let at = 0; at < bytes.length; at += 4) if (at / 4 % lit.image.w >= lit.image.w / 2 === right) sum += bytes[at + 3];
    return sum;
};
const all = Buffer.from(lit.image.d.buffer), igniting = [0, 0.3, 0.6].map(part => glowOnTheWay(lit, 'ignite', part, 100));
assert.ok(half(igniting[0], true) === 0 && half(igniting[1], false) > 20 * half(igniting[1], true) && half(igniting[2], true) > 0);
assert.ok(igniting[1].some((value, at) => at % 4 === 1 && value > 120 && igniting[1][at + 2] > 100), 'the front is hot');
// its colours: one along the badge, or the three of M from left to right; stronger and fainter
const { glowColor } = require(path.join(appDir, 'boost')), small = overlay.downsample(badge.draw(m40e, 'medium'), capWidth, 56);
assert.deepStrictEqual([glowColor('red', 0.5), glowColor('m', 0), glowColor('m', 0.5), glowColor('m', 1)], [[238, 36, 44], [70, 165, 255], [45, 85, 235], [238, 36, 44]]);
const strong = drawGlow(small, null, null, 'm', 1.5), faint = drawGlow(small, null, null, 'blue', 0.55);
const weight = box => { let sum = 0; for (let at = 3; at < box.image.d.length; at += 4) sum += box.image.d[at]; return sum; };
assert.ok(weight(strong) > weight(lit) * 1.15 && weight(faint) < weight(lit) * 0.65);
const bluish = glowOnTheWay(faint, 'ignite', 0.3, 100);
for (let at = 0; at < bluish.length; at += 4) assert.ok(!bluish[at + 3] || bluish[at + 2] >= bluish[at], 'a blue glow has a blue fire');
const going = [0, 0.4, 1].map(part => glowOnTheWay(lit, 'leave', part, 0));
assert.ok(half(going[0], false) >= half(all, false) * 0.98 && half(going[1], true) < half(all, true) * 0.6 && half(going[1], false) > half(all, false) * 0.9);
assert.strictEqual(half(going[2], true) + half(going[2], false), 0);
// the lights follow the turn signal: that side amber, the other nearly out
const amber = (frame, x0, x1) => {
    let count = 0;
    for (let y = 46; y < 56; y++) for (let x = x0; x < x1; x++) { const at = ((y - scene.box.y) * frame.w + x - scene.box.x) * 4; if (frame.d[at + 3] > 200 && frame.d[at] > 235 && frame.d[at + 1] > 130 && frame.d[at + 1] < 190 && frame.d[at + 2] < 90) count++; }
    return count;
};
const turning = new Decor(200, 40, { snow: false, lights: 'mixed', hat: null }).frame(0, { signal: { direction: 'left', phase: 200 } }).canvas;
assert.ok(amber(turning, 0, 95) >= 4 && amber(turning, 110, 200) === 0);
assert.strictEqual(amber(new Decor(200, 40, { snow: false, lights: 'mixed', hat: null }).frame(0, { signal: { direction: 'left', phase: 700 } }).canvas, 0, 95), 0, 'and out in between');

async function main() {
    const app = new EventEmitter();
    const values = new Map(spec.settings.map(entry => [entry.key, entry.default]));
    values.set('switchDelay', 0);         // the wait after a change of mode has its own test
    const listeners = [];
    const settings = {
        get: key => values.get(key),
        set: (key, value) => { values.set(key, value); listeners.forEach(fn => fn(key, value)); },
        onChange: fn => listeners.push(fn),
    };
    const hooks = {}, listening = {};
    const signals = {
        watch: async (iface, instance, fields) => {
            // several parts of the app may listen to one signal
            for (const [name, handler] of Object.entries(fields)) {
                const heard = listening[name] || (listening[name] = new Set());
                heard.add(handler);
                hooks[name] = value => [...heard].forEach(fn => fn(value));
            }
            return { shutdown: async () => { for (const [name, handler] of Object.entries(fields)) listening[name].delete(handler); } };
        },
    };
    const service = implementation.background({ app, settings, signals, spec });
    const actions = {};
    let onVisibility;
    const slider = new EventEmitter();
    const ui = {
        onClick: (id, action) => { actions[id] = action; },
        onVisible: fn => { onVisibility = fn; },
        comp: id => id === 'CL_SIZE' ? slider : null,
        isVisible: () => false,
    };
    implementation.start({ ui, app, settings, spec, background: service });
    actions.CL_ON();
    assert.strictEqual(Renderer.clients.length, 0, 'waits for READY');
    hooks.VehicleCondition({ statusConditionVehicle: 10 });
    const render = Renderer.clients[0];
    assert(render);
    const [create, frame] = render.calls;
    assert.deepStrictEqual([create[1].target, create[1].klass, create[1].contend], ['panel', 'overlay', 0]);
    assert.strictEqual(frame[1], create[1].iw * create[1].ih * 4);
    actions.CL_RIGHT();
    actions.CL_RIGHT();
    actions.CL_DOWN();
    assert.deepStrictEqual([values.get('x'), values.get('y')], [20, 10]);
    assert.strictEqual(render.calls.slice(-1)[0][1].x, create[1].x + 20);
    assert.strictEqual(render.calls.filter(call => call[0] === 'pixels').length, 1, 'movement reuses the texture');
    slider.emit('changed', 9);
    const [resize] = render.calls.slice(-2);
    assert.strictEqual(resize[1].h, 56 + 2 * overlay.overlayPadding(56));
    assert.strictEqual(resize[1].h, resize[1].ih);
    assert.strictEqual(render.calls.filter(call => call[0] === 'pixels').length, 2, 'resize regenerates a pixel-sized texture');
    actions.CL_RESET();
    const before = render.calls.filter(call => call[0] === 'image').slice(-1)[0][1];
    assert.strictEqual(values.get('christmasHat'), false, 'the hat is off until chosen');
    actions.CL_HAT();
    assert.strictEqual(values.get('christmasHat'), true);
    assert.deepStrictEqual(render.calls.slice(-3).map(call => call[0]), ['drop', 'image', 'pixels']);
    const wearing = render.calls.slice(-2)[0][1];
    assert.deepStrictEqual([wearing.w, wearing.h], [before.w, before.h], 'the badge does not move or grow');
    actions.CL_HAT();
    assert.strictEqual(values.get('christmasHat'), false);
    actions.CL_SILVER({ row: 2 });
    assert.strictEqual(values.get('silver'), 'dark');
    assert.deepStrictEqual(render.calls.slice(-3).map(call => call[0]), ['drop', 'image', 'pixels']);
    assert.deepStrictEqual([values.get('x'), values.get('y')], [0, 0]);
    settings.set('logo', 'M3 CRT');
    const [replacement] = render.calls.slice(-2);
    const m3 = badge.plan('M3');
    assert.strictEqual(replacement[1].w, Math.round(m3.width * 56 / m3.height) + 2 * overlay.overlayPadding(56));
    actions.CL_MODEL3({ row: 1 });
    assert.strictEqual(values.get('logo'), 'M40e');
    assert.deepStrictEqual(render.calls.slice(-3).map(call => call[0]), ['drop', 'image', 'pixels']);
    const uploads = render.calls.filter(call => call[0] === 'pixels').length;
    render.emit('ready');
    assert.strictEqual(render.calls.filter(call => call[0] === 'pixels').length, uploads, 'client retains existing texture');
    const custom = spec.screens[0].items.find(item => item[1] === 'CL_MODEL3')[3];
    actions.CL_MODEL3({ row: custom.indexOf('MHT Smecheroasa') });
    assert.strictEqual(values.get('logo'), 'MHT Smecheroasa');
    assert.deepStrictEqual(render.calls.slice(-3).map(call => call[0]), ['drop', 'image', 'pixels']);
    // driving modes: Comfort "same" keeps the badge, its own layout swaps logo and place, hidden closes, Sport brings it back
    const sportImage = render.calls.filter(call => call[0] === 'image').slice(-1)[0][1];
    const calls = render.calls.length;
    hooks.statusFESVehicleDynamicSwitchHMI({ actualValueModeDrivingExperience: 4 });
    assert.strictEqual(render.calls.length, calls, 'Comfort as Sport changes nothing');
    settings.set('comfortSetup', JSON.stringify({ logo: 'Mișu', x: 100 }));
    settings.set('comfortMode', 'own');
    const comfortImage = render.calls.filter(call => call[0] === 'image').slice(-1)[0][1];
    assert.notStrictEqual(comfortImage, sportImage, "Comfort's own logo is drawn");
    assert.strictEqual(comfortImage.x + comfortImage.w / 2, 960 + 100, "at Comfort's own place");
    settings.set('comfortMode', 'hide');
    assert.strictEqual(render.calls.slice(-1)[0][0], 'close', 'hidden in Comfort');
    hooks.statusFESVehicleDynamicSwitchHMI({ actualValueModeDrivingExperience: 28 });
    const back = Renderer.clients.slice(-1)[0].calls.filter(call => call[0] === 'image').slice(-1)[0][1];
    assert.deepStrictEqual([back.x, back.w], [sportImage.x, sportImage.w], 'XtraBoost is Sport: its badge again');
    assert.strictEqual(values.get('logo'), 'MHT Smecheroasa', "Sport's settings untouched");
    const sportRender = Renderer.clients.slice(-1)[0];
    actions.CL_ON();
    assert.strictEqual(sportRender.calls.slice(-1)[0][0], 'close');

    actions.CL_DEMO();
    const clientsBefore = Renderer.clients.length;
    assert.strictEqual(Renderer.clients.length, clientsBefore, 'waits for a fresh standstill sample');
    hooks.statusCarSpeed2({ speedVehicleCentreOfGravity: 0 });
    assert.strictEqual(Renderer.clients.length, clientsBefore + 1);
    hooks.statusCarSpeed2({ speedVehicleCentreOfGravity: 6 });
    assert.strictEqual(Renderer.clients[clientsBefore].calls.slice(-1)[0][0], 'close');
    actions.CL_DEMO();
    hooks.statusCarSpeed2({ speedVehicleCentreOfGravity: 0 });
    onVisibility('MAIN', false);
    assert.strictEqual(Renderer.clients[clientsBefore + 1].calls.slice(-1)[0][0], 'close');
    // snow and lights: off until chosen, in a picture of their own that moves with the badge
    settings.set('enabled', true);
    const last = Renderer.clients[Renderer.clients.length - 1];
    assert.strictEqual(last.decor.length, 0);
    // switched on for the first time in this drive: the badge builds itself up, everything else waits for it
    actions.CL_SNOW();
    const clock = Date.now;
    Date.now = () => clock() - 3600000;         // the car sets its clock back meanwhile
    await new Promise(resolve => setTimeout(resolve, 700));
    assert.ok(last.decor.length === 0 && last.shine.length > 5, 'the snow waits');
    await new Promise(resolve => setTimeout(resolve, 1100));
    assert.strictEqual(last.decor.length, 1);
    Date.now = clock;
    actions.CL_SNOW();
    last.decor.length = 0; last.decorDrops = 0;
    actions.CL_SNOW();
    actions.CL_LIGHTS();
    actions.CL_LIGHTS_COLOR({ row: 2 });
    assert.deepStrictEqual([values.get('snow'), values.get('lights'), values.get('lightsColor')], [true, true, 'warm']);
    assert.deepStrictEqual([last.decor.length, last.decorDrops], [3, 2]);
    const imagesNow = last.calls.filter(call => call[0] === 'image').length;
    await new Promise(resolve => setTimeout(resolve, 1900));
    assert.ok(last.snow > 10, 'it moves');
    assert.strictEqual(last.calls.filter(call => call[0] === 'image').length, imagesNow, 'the badge is not redrawn for it');
    // the band of light ran once and left the badge as it was
    last.shine = last.shine.filter(([area]) => area.h < 100);        // without the building up
    assert.ok(last.shine.length > 10 && last.shine.length < 40, 'one sweep: ' + last.shine.length);
    const light = last.shine.map(([, bytes]) => bytes.reduce((sum, value) => sum + value, 0)), rest = light[light.length - 1];
    assert.ok(Math.max(...light) > rest && light.every(value => value >= rest));
    // XtraBoost: the same letters with a sweep, glow and streaks, over the snow and the lights
    const shone = last.shine.length;
    settings.set('comfortMode', 'same');
    hooks.statusFESVehicleDynamicSwitchHMI({ actualValueModeDrivingExperience: 4 });
    const silver = last.calls.filter(call => call[0] === 'image').length;
    hooks.statusFESVehicleDynamicSwitchHMI({ actualValueModeDrivingExperience: 28 });
    assert.strictEqual(last.calls.filter(call => call[0] === 'image').length, silver, 'the letters chosen stay');
    assert.ok(last.glow.length && last.streak.length && last.decor.length > last.decorDrops, 'glow, streaks and decor together');
    await new Promise(resolve => setTimeout(resolve, 1900));
    assert.ok(last.shine.length > shone + 10);
    // the glow breathes by opacity and leaves the letters free; the streaks ran at the entry, then went
    const breaths = last.levels.filter(level => level !== undefined);
    assert.ok(breaths.length > 8 && Math.min(...breaths) >= 0.45 && Math.max(...breaths) - Math.min(...breaths) > 0.3, String(breaths));
    const halo = last.glow[last.glow.length - 1];
    assert.ok(last.glowBytes.some((value, index) => index % 4 === 3 && value > 120) && last.glowBytes.length === halo.iw * halo.ih * 4);
    const bright = last.streak.length;
    assert.ok(bright > 0 && last.runs > 15);
    await new Promise(resolve => setTimeout(resolve, 500));
    assert.ok(last.gone.includes(4), 'the streaks end by themselves');
    const ended = last.runs;
    actions.CL_STREAKS({ row: 2 });
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.ok(last.runs > ended && last.streak.length === bright + 1, 'or run all the time');
    actions.CL_STREAKS({ row: 0 });
    const ends = () => last.gone.filter(ref => ref === 3).length, glowEnds = ends();
    actions.CL_GLOW({ row: 0 });
    assert.strictEqual(ends(), glowEnds, 'the glow draws back first');
    await new Promise(resolve => setTimeout(resolve, 1100));
    assert.strictEqual(ends(), glowEnds + 1);
    const still = [last.runs, last.levels.length];
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.deepStrictEqual([last.runs, last.levels.length], still, 'both off');
    const shown = last.calls.filter(call => call[0] === 'image').length;
    actions.CL_BOOST({ row: 1 });
    assert.strictEqual(last.calls.filter(call => call[0] === 'image').length, shown + 1, 'or Shadowline, when chosen');
    actions.CL_SHINE(); actions.CL_BOOST({ row: 0 });
    const quiet = last.shine.length;
    hooks.statusFESVehicleDynamicSwitchHMI({ actualValueModeDrivingExperience: 4 });
    hooks.statusFESVehicleDynamicSwitchHMI({ actualValueModeDrivingExperience: 28 });
    await new Promise(resolve => setTimeout(resolve, 700));
    assert.strictEqual(last.shine.length, quiet, 'switched off');
    actions.CL_SNOW(); actions.CL_LIGHTS();
    const flakes = last.snow;
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.strictEqual(last.snow, flakes, 'nothing runs once they are off');
    // the decor's one switch: all of it when nothing was chosen, off and on with the choices kept
    const chosen = () => ['christmasHat', 'snow', 'lights', 'decor'].map(key => values.get(key));
    assert.deepStrictEqual(chosen(), [false, false, false, true]);
    actions.CL_DECOR();
    assert.deepStrictEqual(chosen(), [true, true, true, true]);
    actions.CL_LIGHTS(); actions.CL_DECOR();
    assert.deepStrictEqual(chosen(), [true, true, false, false]);
    const without = last.snow;
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.strictEqual(last.snow, without, 'no snow while the decor is off');
    actions.CL_DECOR();
    assert.deepStrictEqual(chosen(), [true, true, false, true]);
    actions.CL_DECOR(); actions.CL_HAT(); actions.CL_HAT();
    assert.strictEqual(values.get('decor'), true, 'choosing one brings it back');
    actions.CL_HAT(); actions.CL_SNOW();
    // a glow in other modes: a choice for each kind, another colour comes once the old one has drawn back
    const glows = () => last.glow.length, mode = value => hooks.statusFESVehicleDynamicSwitchHMI({ actualValueModeDrivingExperience: value });
    const tone = () => { for (let i = 0; i < last.glowBytes.length; i += 4) if (last.glowBytes[i + 3] > 60) return last.glowBytes[i] > last.glowBytes[i + 2] ? 'red' : 'blue'; return null; };
    mode('PHEV_HYBRID_STANDARD');
    await new Promise(resolve => setTimeout(resolve, 100));
    const calm = glows();
    mode('PHEV_SPORT_STANDARD');
    assert.strictEqual(glows(), calm, 'none until chosen');
    actions.CL_GLOW_SPORT({ row: 2 });
    assert.strictEqual(glows(), calm + 1);
    assert.strictEqual(tone(), 'blue');
    actions.CL_GLOW({ row: 1 });
    mode('PHEV_SPORT_PLUS');
    assert.strictEqual(glows(), calm + 1, 'the blue one first draws back');
    await new Promise(resolve => setTimeout(resolve, 1100));
    assert.strictEqual(glows(), calm + 2);
    assert.strictEqual(tone(), 'red');
    mode('PHEV_ELECTRIC_STANDARD');
    await new Promise(resolve => setTimeout(resolve, 1100));
    assert.strictEqual(glows(), calm + 2, 'Electric has its own choice');
    actions.CL_GLOW_SPORT({ row: 0 });
    actions.CL_STRENGTH({ row: 2 });
    assert.strictEqual(values.get('strength'), 'high');
    // the full preview: XtraBoost, the speed and the colours chosen, standing still, and over by itself or on moving
    actions.CL_GLOW_ELECTRIC({ row: 3 });
    await new Promise(resolve => setTimeout(resolve, 50));
    const seen = glows(), now = Date.now;
    let ahead = 0;
    Date.now = () => now() + ahead;
    actions.CL_SHOW();
    hooks.statusCarSpeed2({ speedVehicleCentreOfGravity: 0 });
    await new Promise(resolve => setTimeout(resolve, 200));
    const later = async ms => { ahead += ms; hooks.statusCarSpeed2({ speedVehicleCentreOfGravity: 0 }); await new Promise(resolve => setTimeout(resolve, 250)); };
    await later(4000);
    assert.strictEqual(service.demo.current(), 'show');
    await new Promise(resolve => setTimeout(resolve, 1200));
    assert.ok(glows() > seen && last.streak.length > bright, 'XtraBoost in the preview');
    await later(4900); await later(4000);
    await later(4000);
    await new Promise(resolve => setTimeout(resolve, 1200));
    assert.ok(service.demo.current() === 'show' && glows() > seen + 1, 'then the colour chosen for Electric');
    await later(3600); await later(1200);
    assert.strictEqual(service.demo.selected(), null, 'and it ends by itself');
    actions.CL_SHOW();
    hooks.statusCarSpeed2({ speedVehicleCentreOfGravity: 0 });
    assert.strictEqual(service.demo.current(), 'show');
    hooks.statusCarSpeed2({ speedVehicleCentreOfGravity: 300 });
    assert.strictEqual(service.demo.selected(), null, 'or as the car moves');
    Date.now = now;
    actions.CL_GLOW_ELECTRIC({ row: 0 });
    await new Promise(resolve => setTimeout(resolve, 2600));
    // once in a while the hat's tail swings and a light climbs the stripes; both leave the badge as it was
    const real = Date.now;
    let skew = 0;
    Date.now = () => real() + skew;
    actions.CL_SHINE(); actions.CL_HAT();
    await new Promise(resolve => setTimeout(resolve, 100));
    last.shine.length = 0;
    skew += 31000;
    await new Promise(resolve => setTimeout(resolve, 4200));
    const swings = last.shine.slice();
    assert.ok(swings.length > 8 && swings.every(([area]) => area.h < 100 && area.w < 100), 'only the hat is drawn again: ' + swings.length);
    assert.ok(swings.some(([, bytes]) => !bytes.equals(swings[swings.length - 1][1])));
    // driving: the tail leans and flutters a few times a second, and comes back to rest
    last.shine.length = 0;
    hooks.statusCarSpeed2({ speedVehicleCentreOfGravity: 100 / 0.015625 });
    await new Promise(resolve => setTimeout(resolve, 4500));
    const fluttering = last.shine.length;
    assert.ok(fluttering > 6 && fluttering < 32, 'in the wind: ' + fluttering);
    assert.ok(!last.shine[fluttering - 1][1].equals(swings[swings.length - 1][1]));
    hooks.statusCarSpeed2({ speedVehicleCentreOfGravity: 0 });
    await new Promise(resolve => setTimeout(resolve, 7500));
    // its own swing may have come round meanwhile: that ends at rest too
    const restful = () => last.shine[last.shine.length - 1][1].equals(swings[swings.length - 1][1]);
    if (!restful()) await new Promise(resolve => setTimeout(resolve, 3000));
    assert.ok(restful(), 'the tail hangs as before');
    last.shine.length = 0;
    skew += 240000;
    await new Promise(resolve => setTimeout(resolve, 3400));
    const climbing = last.shine.filter(([area]) => area.w > 150);
    assert.ok(climbing.length > 15, 'the stripes light up: ' + climbing.length);
    const rows = climbing[Math.floor(climbing.length / 2)][1], after = climbing[climbing.length - 1][1], wide = climbing[0][0].w;
    let far = 0;
    for (let at = 0; at < rows.length; at += 4) if (rows[at] !== after[at] && at / 4 % wide > wide * 0.5) far++;
    assert.strictEqual(far, 0, 'the letters stay as they are');
    Date.now = real;
    app.emit('shutdown');
    console.log('Cluster Logo catalog, textures, renderer lifecycle and controls passed (' + models.length + ' badges).');
}

main().catch(error => { console.error(error); process.exit(1); });
