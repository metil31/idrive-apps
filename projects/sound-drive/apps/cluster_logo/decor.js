'use strict';

const { Canvas } = require('./kit/canvas');
const { fill } = require('./kit/indicators');

/**
 * decor.js - slow snow round the badge and a string of lights under it, in a picture of their own over the badge's.
 * Sizes follow the badge's height h. Snow keeps off the letters and the hat.
 */
const COLORS = {
    mixed: [[232, 60, 60], [70, 190, 95], [255, 190, 70], [80, 150, 240]],
    m: [[90, 170, 240], [60, 95, 190], [232, 60, 75]],
    warm: [[255, 196, 110]],
    cold: [[200, 225, 255]],
};
const LOOP_MS = 8000;           // one fall of the snow, one round of the lights
const FLAKES = 30, LEVELS = 12;
const SIDE = 0.75, ABOVE = 1.05, BELOW = 1.7;
const SIGNAL = [255, 150, 30];
const WIRE = '#38473f', SOCKET = '#2f3a34';
const fraction = value => value - Math.floor(value);

/** Where the decor's picture lies, from the badge's corner. */
function decorBox(width, h) {
    return { x: -Math.ceil(SIDE * h), y: -Math.ceil(ABOVE * h), w: width + 2 * Math.ceil(SIDE * h), h: Math.ceil(ABOVE * h) + Math.ceil(BELOW * h) };
}

class Decor {
    /** hat: { left, right }, the hat's sides from the badge's left edge, or null */
    constructor(width, h, { snow, lights, hat }) {
        Object.assign(this, { width, h, snow, hat, box: decorBox(width, h), sprites: new Map() });
        this.colors = lights ? COLORS[lights] || COLORS.mixed : null;
        this.still = new Canvas(this.box.w, this.box.h);
        if (!this.colors) return;
        this.count = Math.max(1, Math.round(width / (h * 0.62)));
        const step = this.step = width / this.count, wire = [];
        for (let lamp = 0; lamp < this.count; lamp++) {
            for (let part = 0; part <= 12; part++) {
                const u = part / 12;
                wire.push([(lamp + u) * step - this.box.x, h * (1.05 + 0.52 * u * (1 - u)) - this.box.y]);
            }
        }
        this.still.polyline(wire, Math.max(1, h * 0.022), WIRE);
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

    /** signal: { direction: 'left' | 'right' | 'both', phase }, the car indicating: that side's lights blink with it */
    frame(ms, signal = null) {
        const t = fraction(ms / LOOP_MS), { h, width, box } = this, canvas = new Canvas(box.w, box.h);
        canvas.d.set(this.still.d);
        if (this.colors) for (let lamp = 0; lamp < this.count; lamp++) {
            const mine = signal && (signal.direction === 'both' || signal.direction === 'left' === lamp < this.count / 2);
            const on = mine ? fill(signal.phase).light * Math.min(1, signal.phase / 90) :
                signal ? 0.15 : 0.5 + 0.5 * Math.sin(2 * Math.PI * (2 * t + lamp % 2 / 2));
            const sprite = this.lamp(mine ? SIGNAL : this.colors[lamp % this.colors.length], Math.round(LEVELS * on));
            canvas.blit(sprite, (lamp + 0.5) * this.step - box.x - sprite.w / 2, h * 1.265 - box.y - sprite.h / 2);
        }
        if (this.snow) for (let flake = 0; flake < FLAKES; flake++) {
            const phase = fraction(flake * 0.7548777 + 0.2), fall = fraction(phase + t);
            const x = fraction(flake * 0.5698403 + 0.3) * (width + 1.3 * h) - 0.65 * h + Math.sin(2 * Math.PI * (t + phase)) * h * 0.08;
            const y = (fall * 2.7 - ABOVE) * h;
            const r = Math.max(0.7, h * (0.02 + 0.024 * fraction(flake * 0.381966))), halo = r * 1.9 + 1;
            if (this.hat && x > this.hat.left - halo && x < this.hat.right + halo && y < 0.15 * h && y > -h) continue;
            const over = x > -halo && x < width + halo;
            const clear = over ? Math.max(-halo - y, y - h - halo) / (0.12 * h) : 1;
            const shown = Math.max(0, Math.min(1, clear)) * Math.min(1, fall / 0.15) * Math.min(1, (1 - fall) / 0.25);
            if (shown <= 0) continue;
            canvas.circle(x - box.x, y - box.y, r * 1.9, [215, 230, 255, Math.round(38 * shown)]);
            canvas.circle(x - box.x, y - box.y, r, [240, 246, 255, Math.round(205 * shown)]);
        }
        return canvas;
    }
}

module.exports = { Decor, decorBox, LIGHTS: Object.keys(COLORS), LOOP_MS };
