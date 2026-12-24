'use strict';

const { labelText } = require('./kit/oem-label');
const { fill, pulse, smooth } = require('./kit/indicators');
const { drawArrival, roundMetres, FRAME_MS } = require('./kit/arrival-flag');

const TEXTURE_SCALE = 2;
const WIDTH = 410, HEIGHT = 64;
const Y = { high: 122, middle: 186, low: 252 };
const ARROW_W = 40, ARROW_H = 30;
const ARROW = [[-14, -5], [0, -5], [0, -11], [14, 0], [0, 11], [0, 5], [-14, 5]];
const GREEN = [67, 255, 107], RED = [238, 48, 56], DIM_ALPHA = 0.57;
const HEAD = 0.3;               // so much of the arrow is there as the lamp comes on; the rest fills
const LEAVE_BACK = 30, LEAVE_WAY = 23, GHOSTS = 4;
const TAIL_W = 60, TAIL_H = 16, TAIL_COLORS = [[90, 170, 240], [68, 102, 200], [238, 67, 82]];
// the HUD's top class: a theme that takes the HUD (its own HUD in Sport) draws in the classes below, so ours stay over it
const HUD_CLASS = 'alert', HUD_Z = 900;

/** The arrow's outline from its tail up to x. */
function upTo(x) {
    const out = [];
    ARROW.forEach((a, index) => {
        const b = ARROW[(index + 1) % ARROW.length], inside = a[0] <= x;
        if (inside) out.push(a);
        if (inside !== b[0] <= x) out.push([x, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])]);
    });
    return out;
}

/** The arrow filled from its tail, over a faint one that stays while the signal is on. */
function drawArrow(cv, direction, color, part, light) {
    const mirror = direction === 'left' ? -1 : 1;
    const draw = (outline, alpha) => cv.fill(outline.map(([x, y]) => [ARROW_W / 2 + x * mirror, ARROW_H / 2 + y]), color.concat(Math.round(255 * alpha)));
    draw(ARROW, 0.17 * Math.min(1, light + 0.6));
    const shape = part >= 1 ? ARROW : upTo(-14 + 28 * part);
    if (light > 0 && shape.length > 2 && part > 0) draw(shape, light);
}

/** The arrow with its fading traces behind it, for sliding off: LEAVE_BACK wider on the tail's side. */
function drawLeaving(cv, direction) {
    const mirror = direction === 'left' ? -1 : 1, middle = direction === 'left' ? ARROW_W / 2 : LEAVE_BACK + ARROW_W / 2;
    for (let ghost = GHOSTS; ghost >= 0; ghost--) {
        const alpha = ghost ? 0.16 * (1 - ghost / (GHOSTS + 1)) : 1;
        cv.fill(ARROW.map(([x, y]) => [middle + (x - 3.5 * ghost) * mirror, ARROW_H / 2 + y]), GREEN.concat(Math.round(255 * alpha)));
    }
}

/** XtraBoost: streaks in the M colours running off the arrow's tail. */
function drawTail(cv, direction, phase, strength) {
    const steps = 10;
    for (let line = 0; line < 6; line++) {
        const run = (line * 0.37 + phase / 520) % 1, length = 40 - 3 * (line % 3), y = 1.5 + line * 2.3;
        for (let step = 0; step < steps; step++) {
            const from = run * 14 + length * step / steps, x = direction === 'left' ? from : TAIL_W - from - length / steps;
            const alpha = Math.round(255 * strength * (1 - step / steps) * (1 - 0.7 * run));
            if (alpha > 0) cv.fillRect(x, y, length / steps, 1.6, TAIL_COLORS[Math.floor(line / 2)].concat(alpha));
        }
    }
}

function boundedSetting(settings, key, fallback, min, max) {
    const value = settings.get(key);
    return Number.isFinite(value) ? Math.round(Math.max(min, Math.min(max, value))) : fallback;
}

class HudOutput {
    constructor(makeClient, ScaledCanvas) {
        this.makeClient = makeClient;
        this.ScaledCanvas = ScaledCanvas;
        this.client = null;
        this.layers = {};
        this.ready = false;
        this.states = {};       // the renderer's word on each of our layers: shown, waiting, suspended ...
        this.target = null;     // the renderer's word on the HUD slot: { state, holder, reason }
    }

    /** The least visible state among our layers on screen, with its reason: { state, reason } or null. */
    layerState() {
        const order = ['error', 'suspended', 'waiting', 'stalled'];
        const live = Object.keys(this.layers).map(name => this.states[this.layers[name].ref]).filter(Boolean);
        for (const state of order) {
            const hit = live.find(entry => entry.state === state);
            if (hit) return hit;
        }
        return live.length ? { state: 'shown', reason: '' } : null;
    }

    update(view, settings) {
        if (view.direction === 'off' && !view.eta && !view.leaving) { this.stop(); return; }
        this.last = { view, settings };
        if (!this.client) {
            const c = this.client = this.makeClient();
            c.on('ready', () => {
                if (c !== this.client) return;
                this.ready = true;
                Object.keys(this.layers).forEach((name) => { this.layers[name].key = null; });
                this.update(this.last.view, this.last.settings);
            });
            c.on('disconnected', () => { this.ready = false; this.states = {}; this.target = null; });
            c.on('layer', (ref, state, reason) => { if (c === this.client) this.states[ref] = { state, reason: reason || '' }; });
            // the HUD slot itself: waiting or parked with holder "foreign" means another app's scene has the HUD
            c.on('target', (target, state, holder, reason) => {
                if (c === this.client && target === 'hud') this.target = { state, holder: holder || '', reason: reason || '' };
            });
            c.connect();
        }
        if (!this.ready) return;
        const dim = settings.get('brightness') === 'dim';
        if (view.eta) {
            const near = view.arrival !== null && view.arrival !== undefined, now = Date.now();
            const key = near ? 'flag|' + roundMetres(view.arrival) + '|' + Math.floor(now / FRAME_MS) : view.eta + '|' + dim;
            this.render('eta', 195, Y[settings.get('position')] || Y.low, WIDTH, HEIGHT, key, (cv) => {
                if (near) drawArrival(cv, view.arrival, '', now, WIDTH, HEIGHT, false);
                else labelText(cv, view.eta, WIDTH / 2, 40, 18, dim ? { number: [245, 245, 245, 165], unit: [163, 173, 178, 165] } : {});
            });
        } else this.drop('eta');

        const centre = 400 + boundedSetting(settings, 'indicatorX', 0, -100, 100);
        const y = boundedSetting(settings, 'indicatorY', 286, 126, 366) - ARROW_H / 2;
        const halfGap = boundedSetting(settings, 'indicatorGap', 362, 122, 482) / 2;
        const hazards = view.direction === 'both', color = hazards ? RED : GREEN;
        const { part, light } = hazards ? { part: 1, light: pulse(view.phase) } : fill(view.phase), whole = HEAD + (1 - HEAD) * part;
        const level = Math.round(light * (dim ? DIM_ALPHA : 1) * 20) / 20, filled = Math.round(whole * 14) / 14;
        // the picture is drawn once; only its place and opacity move
        if (view.leaving) {
            const { direction, part } = view.leaving, side = direction === 'left' ? -1 : 1, gone = smooth(part);
            const from = centre + side * halfGap - ARROW_W / 2 - (side > 0 ? LEAVE_BACK : 0);
            this.render('leaving', Math.round(from + side * LEAVE_WAY * gone), y, ARROW_W + LEAVE_BACK, ARROW_H, direction, cv => drawLeaving(cv, direction));
            const { leaving } = this.layers;
            if (leaving) this.client.set(leaving.ref, { opacity: Math.round(100 * (1 - gone) * (dim ? DIM_ALPHA : 1)) / 100 });
        } else this.drop('leaving');
        for (const direction of ['left', 'right']) {
            if (view.direction !== direction && view.direction !== 'both') { this.drop(direction); this.drop(direction + 'Tail'); continue; }
            const x = Math.round(centre + (direction === 'left' ? -halfGap : halfGap) - ARROW_W / 2);
            this.render(direction, x, y, ARROW_W, ARROW_H, [hazards, filled, level].join('|'), (cv) => {
                drawArrow(cv, direction, color, filled, level);
            });
            if (hazards || !view.boost) { this.drop(direction + 'Tail'); continue; }
            const tail = level * filled, tailX = direction === 'left' ? x + ARROW_W - 4 : x - TAIL_W + 4;
            this.render(direction + 'Tail', tailX, y + (ARROW_H - TAIL_H) / 2, TAIL_W, TAIL_H, tail ? 'run|' + Math.round(view.phase / 40) : 'off', (cv) => {
                if (tail) drawTail(cv, direction, view.phase, tail);
            });
        }
    }

    render(name, x, y, w, h, key, draw) {
        let layer = this.layers[name];
        if (!layer) {
            const ref = this.client.image({ target: 'hud', klass: HUD_CLASS, z: HUD_Z + (name === 'eta' ? 12 : 13),
                x, y, w, h, iw: w * TEXTURE_SCALE, ih: h * TEXTURE_SCALE, sampling: 'bilinear', fps: 25, yield: 1 });
            if (!ref) return;
            layer = this.layers[name] = { ref, x, y, key: null };
        } else if (x !== layer.x || y !== layer.y) {
            this.client.set(layer.ref, { x, y });
            Object.assign(layer, { x, y });
        }
        if (key === layer.key) return;
        const cv = new this.ScaledCanvas(w, h, TEXTURE_SCALE).clear();
        draw(cv);
        const pixels = cv.canvas.d;
        const bytes = Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength);
        if (this.client.pixels(layer.ref, null, bytes)) layer.key = key;
    }

    drop(name) {
        if (!this.layers[name]) return;
        this.client.drop(this.layers[name].ref);
        delete this.states[this.layers[name].ref];
        delete this.layers[name];
    }

    stop() {
        if (!this.client) return;
        Object.keys(this.layers).forEach((name) => this.drop(name));
        this.client.close();
        this.client = null;
        this.ready = false;
        this.states = {};
        this.target = null;
    }
}

module.exports = { HudOutput, HUD_CLASS, HUD_Z };
