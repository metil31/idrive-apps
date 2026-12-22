'use strict';

const { Canvas } = require('./kit/canvas');
const { fill } = require('./kit/indicators');

/**
 * decor.js - snow round the badge and a string of lights under it, in a picture of their own over the badge's. Sizes
 * follow the badge's height h. Snow keeps off the letters and the hat, and drives past faster the faster the car goes;
 * the string of lights sways in the same wind, and some snow blows off the letters when the car sets off.
 *
 *   frame(ms, { signal, kmh, light, tint }) -> { canvas, areas }
 * canvas is the same one every time; areas are the parts of it that have changed (null: all of it), so only those are
 * sent to the display. At most AREAS, as the renderer's client sends the whole picture for more.
 */
const COLORS = {
    mixed: [[232, 60, 60], [70, 190, 95], [255, 190, 70], [80, 150, 240]],
    m: [[90, 170, 240], [60, 95, 190], [232, 60, 75]],
    warm: [[255, 196, 110]],
    cold: [[200, 225, 255]],
};
const LIGHTS_MS = 4000;         // one round of the lights
const FLAKES = 32, LEVELS = 12, AREAS = 14;
const SIDE = 0.75, ABOVE = 1.05, BELOW = 1.7, DEEP = ABOVE + BELOW - 0.05;
const FALL = 0.34, WIND = 1.5, FAST_KMH = 120, GUST_S = 1.2;    // heights of the badge a second
const FLICKER = [[0, 100], [190, 340], [400, 440]], FLICKER_MS = 440, FLICKER_EVERY_MS = 60000;
const STRING_STEP_MS = 190, SIGNAL_STEP_MS = 90, STILL = 0.04;  // the string in the wind: how often it is drawn, and when it hangs still
const SPECKS = 40, SPECK_MS = 1250, SPECKS_MS = 2200, PARKED_MS = 10000;
const SIGNAL = [255, 150, 30];
const WIRE = '#38473f', SOCKET = '#2f3a34';
const fraction = value => value - Math.floor(value);

/** Where the decor's picture lies, from the badge's corner. */
function decorBox(width, h) {
    return { x: -Math.ceil(SIDE * h), y: -Math.ceil(ABOVE * h), w: width + 2 * Math.ceil(SIDE * h), h: Math.ceil(ABOVE * h) + Math.ceil(BELOW * h) };
}

/** Where snow can blow off: the letters' upper edges near the badge's top, as [x, y]. */
function topEdge({ w, h, d }) {
    const out = [];
    for (let x = 1; x < w - 1; x++) for (let y = 0; y < 0.22 * h; y++) if (d[(y * w + x) * 4 + 3] > 127) { out.push([x, y]); break; }
    return out;
}

const areaOf = ({ w, h }) => w * h;
function join(a, b) {
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** The areas joined with their neighbours, the cheapest first, until few enough are left. */
function gather(areas, most, split) {
    const parts = [[], []];
    areas.forEach(area => parts[area.y + area.h / 2 < split ? 0 : 1].push(area));
    parts.forEach(part => part.sort((a, b) => a.x - b.x));
    while (parts[0].length + parts[1].length > most) {
        let best = null;
        for (const part of parts) for (let i = 1; i < part.length; i++) {
            const both = join(part[i - 1], part[i]), cost = areaOf(both) - areaOf(part[i - 1]) - areaOf(part[i]);
            if (!best || cost < best.cost) best = { part, i, both, cost };
        }
        if (!best) break;
        best.part.splice(best.i - 1, 2, best.both);
    }
    return parts[0].concat(parts[1]);
}

class Decor {
    /** hat: { left, right }, the hat's sides from the badge's left edge, or null; edge: topEdge() for the snow that blows off;
     * flakes: how many */
    constructor(width, h, { snow, lights, hat, edge = [], flakes = FLAKES, random = Math.random }) {
        const box = decorBox(width, h);
        Object.assign(this, { width, h, hat, box, random, sprites: new Map(), last: null, wind: 0, drawn: [], shown: [], flicker: null });
        this.edge = snow ? edge.filter(([x]) => !hat || x < hat.left || x > hat.right) : [];
        Object.assign(this, { specks: [], left: 0, parked: null, swaying: false, stringAt: -Infinity });
        this.canvas = new Canvas(box.w, box.h);
        this.base = new Canvas(box.w, box.h);       // the string with its lights, without the snow
        this.flakes = Array.from({ length: snow ? flakes : 0 }, (_, i) => ({ x: fraction(i * 0.5698403 + 0.3), y: fraction(i * 0.7548777 + 0.2),
            pace: 0.7 + 0.6 * fraction(i * 0.381966), sway: fraction(i * 0.618034), r: Math.max(0.7, h * (0.018 + 0.024 * fraction(i * 0.381966))) }));
        this.colors = lights ? COLORS[lights] || COLORS.mixed : null;
        this.count = 0;
        if (!this.colors) return;
        this.count = Math.max(1, Math.round(width / (h * 0.62)));
        const step = this.step = width / this.count, wire = [];
        for (let lamp = 0; lamp < this.count; lamp++) {
            for (let part = 0; part <= 12; part++) {
                const u = part / 12;
                wire.push([(lamp + u) * step - box.x, h * (1.05 + 0.52 * u * (1 - u)) - box.y]);
            }
        }
        this.wire = new Canvas(box.w, box.h);
        this.wire.polyline(wire, Math.max(1, h * 0.022), WIRE);
        this.base.d.set(this.wire.d);
    }

    lamp(color, level) {
        const key = color + ':' + level;
        if (!this.sprites.has(key)) {
            const r = Math.max(1.2, this.h * 0.052), size = 2 * Math.ceil(r * 4.4) + 1, c = size / 2, on = level / LEVELS;
            const sprite = new Canvas(size, size);
            if (level) for (let ring = 8; ring > 0; ring--) sprite.circle(c, c, r * (1 + ring * 0.42), color.concat(Math.round(15 * on)));
            sprite.fillRect(c - r * 0.4, c - r * 1.55, r * 0.8, r * 0.8, SOCKET);
            sprite.circle(c, c, r, color.map(value => Math.round(value * (0.3 + 0.7 * on))));
            if (level) sprite.circle(c - r * 0.25, c - r * 0.2, r * 0.42, [255, 255, 255, Math.round(190 * on)]);
            this.sprites.set(key, sprite);
        }
        return this.sprites.get(key);
    }

    /** x, y from the badge's corner, r round it, as whole pixels of the picture; null when outside. */
    around(x, y, left, right, up, down) {
        const { box } = this, x0 = Math.max(0, Math.floor(x - left) - box.x), y0 = Math.max(0, Math.floor(y - up) - box.y);
        const x1 = Math.min(box.w, Math.ceil(x + right) - box.x + 1), y1 = Math.min(box.h, Math.ceil(y + down) - box.y + 1);
        return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
    }

    copy(from, to, area) {
        for (let y = area.y; y < area.y + area.h; y++) {
            const start = (y * from.w + area.x) * 4;
            to.d.set(from.d.subarray(start, start + area.w * 4), start);
        }
    }

    /** One lamp flickers twice once in a while: is it out now? */
    out(lamp, ms) {
        const { flicker } = this;
        if (!flicker || ms - flicker.at > FLICKER_MS) {
            this.flicker = { lamp: Math.floor(this.random() * this.count), at: ms + FLICKER_EVERY_MS * (0.75 + 0.5 * this.random()) };
            return false;
        }
        return lamp === flicker.lamp && FLICKER.some(([from, to]) => ms - flicker.at >= from && ms - flicker.at < to);
    }

    /** The string where the wind holds it: between two lamps' hooks it hangs out to the left and ripples. */
    string(ms) {
        const { h, box, base, step, wind } = this, points = [], hang = [];
        const strip = this.around(0, h, 0.35 * h, this.width + 0.3 * h, 0, 0.62 * h);
        for (let y = strip.y; y < strip.y + strip.h; y++) base.d.fill(0, (y * base.w + strip.x) * 4, (y * base.w + strip.x + strip.w) * 4);
        for (let lamp = 0; lamp < this.count; lamp++) {
            const aside = h * wind * (-0.13 + 0.05 * Math.sin(ms / 230 - lamp * 0.9)), up = h * wind * (0.04 * Math.sin(ms / 190 - lamp * 1.1) - 0.02);
            hang.push([aside, up]);
            for (let part = 0; part <= 12; part++) {
                const u = part / 12, slack = 4 * u * (1 - u);
                points.push([(lamp + u) * step + aside * slack - box.x, h * (1.05 + 0.13 * slack) + up * slack - box.y]);
            }
        }
        base.polyline(points, Math.max(1, h * 0.022), WIRE);
        this.hang = hang;
        return strip;
    }

    light(ms, signal, changed) {
        const { h, box } = this;
        if (!this.count) return;
        const swaying = this.wind > STILL;
        if (swaying) {
            if (ms - this.stringAt < (signal ? SIGNAL_STEP_MS : STRING_STEP_MS)) return;
            this.stringAt = ms;
            changed.push(this.string(ms));
        } else if (this.swaying) {
            const strip = this.around(0, h, 0.35 * h, this.width + 0.3 * h, 0, 0.62 * h);
            this.copy(this.wire, this.base, strip);
            changed.push(strip);
        }
        if (swaying || this.swaying) this.shown = [];
        this.swaying = swaying;
        for (let lamp = 0; lamp < this.count; lamp++) {
            const mine = signal && (signal.direction === 'both' || signal.direction === 'left' === lamp < this.count / 2);
            const on = mine ? fill(signal.phase).light * Math.min(1, signal.phase / 90) :
                signal ? 0.15 : 0.5 + 0.5 * Math.sin(2 * Math.PI * (ms / LIGHTS_MS + lamp % 2 / 2));
            const level = this.out(lamp, ms) && !signal ? 0 : Math.round(LEVELS * on);
            const color = mine ? SIGNAL : this.colors[lamp % this.colors.length], look = color + ':' + level;
            if (this.shown[lamp] === look) continue;
            this.shown[lamp] = look;
            const [aside, up] = swaying ? this.hang[lamp] : [0, 0], sprite = this.lamp(color, level);
            const x = Math.round((lamp + 0.5) * this.step + aside - box.x - sprite.w / 2), y = Math.round(h * 1.265 + up - box.y - sprite.h / 2);
            if (swaying) { this.base.blit(sprite, x, y); continue; }
            const x0 = Math.max(0, x), y0 = Math.max(0, y);
            const area = { x: x0, y: y0, w: Math.min(box.w, x + sprite.w) - x0, h: Math.min(box.h, y + sprite.h) - y0 };
            // the glows of two lamps never meet: each has its own square of the string
            this.copy(this.wire, this.base, area);
            this.base.blit(sprite, x, y);
            changed.push(area);
        }
    }

    /** Draws a flake; its area, or null when it is behind the letters or the hat. light: how strong the badge's glow is, tint(u) its colour. */
    flake({ x: fx, y: fy, sway, r }, ms, light, tint) {
        const { h, width, box, wind, canvas } = this, across = width + 2 * SIDE * h;
        const x = fx * across - SIDE * h + Math.sin(ms / 1270 + 2 * Math.PI * sway) * h * 0.07 * (1 - wind), y = (fy * DEEP - ABOVE) * h, halo = r * 1.9 + 1;
        if (this.hat && x > this.hat.left - halo && x < this.hat.right + halo && y < 0.15 * h && y > -h) return null;
        const over = x > -halo && x < width + halo, clear = over ? Math.max(-halo - y, y - h - halo) / (0.12 * h) : 1;
        const shown = Math.max(0, Math.min(1, clear)) * Math.min(1, fy / 0.15, (1 - fy) / 0.25, fx / 0.06, (1 - fx) / 0.06);
        if (shown <= 0.01) return null;
        const near = light ? light * Math.max(0, 1 - Math.hypot(Math.max(0, -x, x - width), Math.max(0, -y, y - h)) / (0.75 * h)) : 0;
        const color = near ? tint(Math.max(0, Math.min(1, x / width))) : null;
        const lit = (own, white) => color ? own.map((value, index) => Math.round(value + (color[index] * (1 - white) + 255 * white - value) * near)) : own;
        const body = lit([240, 246, 255], 0.28), glow = lit([215, 230, 255], 0.1);
        const cx = x - box.x, cy = y - box.y;
        canvas.circle(cx, cy, r * 1.9, glow.concat(Math.round(38 * shown)));
        const side = WIND * Math.pow(wind, 0.8), down = FALL + 0.12 * wind, speed = Math.hypot(side, down), length = 0.16 * h * wind;
        const steps = Math.ceil(length / (0.9 * r));
        if (steps <= 1) canvas.circle(cx, cy, r, body.concat(Math.round(205 * shown)));
        else {
            for (let step = steps; step > 0; step--) {
                const u = step / steps, tx = x + side / speed * length * u, ty = y - down / speed * length * u;
                if (tx > -2 && tx < width + 2 && ty > -2 && ty < h + 2) continue;
                canvas.circle(tx - box.x, ty - box.y, r * (1 - 0.45 * u), body.concat(Math.round(150 * (1 - u) * shown)));
            }
            canvas.circle(cx, cy, r, body.concat(Math.round(205 * shown)));
        }
        return this.around(x, y, halo, halo + length, halo + length, halo);
    }

    /** Snow blows off the letters when the car sets off after standing for a while. */
    setOff(ms, kmh) {
        if (kmh === null || !this.edge.length) return;
        if (kmh < 1) { if (this.parked === null) this.parked = ms; return; }
        if (kmh < 3) return;
        if (this.parked !== null && ms - this.parked >= PARKED_MS) {
            const { h, random } = this;
            this.left = ms;
            this.specks = Array.from({ length: SPECKS }, () => {
                const [x, y] = this.edge[Math.floor(random() * this.edge.length)];
                return { x, y: y - 0.03 * h, at: 900 * random(), side: 0.9 + 0.8 * random(), up: 0.2 + 0.25 * random(), r: Math.max(0.7, h * (0.015 + 0.017 * random())) };
            });
        }
        this.parked = null;
    }

    speck({ x, y, at, side, up, r }, ms) {
        const { h, box, canvas, hat } = this, part = (ms - this.left - at) / SPECK_MS;
        if (part <= 0 || part >= 1) return null;
        const px = x - side * h * part * part, py = y - up * h * Math.sin(Math.min(1, part * 1.2) * Math.PI / 2), halo = r * 1.9 + 1;
        if (hat && px > hat.left - halo && px < hat.right + halo) return null;
        const shown = Math.min(1, part / 0.08) * Math.pow(1 - part, 0.8);
        canvas.circle(px - box.x, py - box.y, r * 1.9, [215, 230, 255, Math.round(45 * shown)]);
        canvas.circle(px - box.x, py - box.y, r, [246, 250, 255, Math.round(235 * shown)]);
        return this.around(px, py, halo, halo, halo, halo);
    }

    /** kmh: null when it is not known. signal: { direction: 'left' | 'right' | 'both', phase }, the car indicating: that side's lights blink with it.
     * light, tint(u): the badge's glow, 0 to 1, and its colour along the badge. */
    frame(ms, { signal = null, kmh = 0, light = 0, tint = null } = {}) {
        const first = this.last === null, dt = first ? 0 : Math.max(0, Math.min(0.5, (ms - this.last) / 1000)), changed = [];
        this.last = ms;
        this.wind += (Math.min(1, Math.max(0, kmh) / FAST_KMH) - this.wind) * Math.min(1, dt / GUST_S);
        if (this.wind < 0.004) this.wind = 0;
        this.setOff(ms, kmh);
        this.light(ms, signal, changed);
        if (first) this.canvas.d.set(this.base.d);
        else this.drawn.concat(changed).forEach(area => this.copy(this.base, this.canvas, area));
        changed.push(...this.drawn);
        const across = this.width / this.h + 2 * SIDE;
        this.drawn = [];
        for (const flake of this.flakes) {
            flake.y = fraction(flake.y + dt * (FALL + 0.12 * this.wind) * flake.pace / DEEP);
            flake.x = fraction(flake.x - dt * WIND * Math.pow(this.wind, 0.8) * flake.pace / across + 1);
            const area = this.flake(flake, ms, light, tint);
            if (area) this.drawn.push(area);
        }
        if (this.specks.length) {
            this.specks.forEach(speck => { const area = this.speck(speck, ms); if (area) this.drawn.push(area); });
            if (ms - this.left > SPECKS_MS) this.specks = [];
        }
        return { canvas: this.canvas, areas: first ? null : gather(changed.concat(this.drawn), AREAS, (ABOVE + 0.5) * this.h) };
    }
}

/** The areas' pixels one after another, as the renderer's client takes them. */
function pack(canvas, areas) {
    const out = Buffer.allocUnsafe(areas.reduce((sum, area) => sum + areaOf(area) * 4, 0));
    let to = 0;
    for (const { x, y, w, h } of areas) for (let row = y; row < y + h; row++) {
        const from = (row * canvas.w + x) * 4;
        out.set(canvas.d.subarray(from, from + w * 4), to);
        to += w * 4;
    }
    return out;
}

module.exports = { Decor, decorBox, topEdge, pack, LIGHTS: Object.keys(COLORS) };
