'use strict';

const { Canvas } = require('./kit/canvas');
const { blurMask } = require('./blur');

/**
 * boost.js - what the badge gets in XtraBoost: a red glow round its letters, in a picture over the badge's with the
 * letters left out, and streaks in the M colours running off its left side.
 */
const GLOW = [238, 36, 44], GLOW_PAD = 0.6;
const BREATH_MS = 2600, BREATH_LOW = 0.45;
const COLORS = [[90, 170, 240], [68, 102, 200], [238, 67, 82]];
const LINES = 9, LONGEST = 1.7, SLANT = 0.58;
const LEAVE_MS = 900, IGNITE_MS = 1300;
const RUN_MS = 1500, RUNS_PER_SECOND = 1.1;
const fraction = value => value - Math.floor(value);

/** badge: the letters at their size on screen; hat: hatFor() or null; snow: snowCap() or null. Drawn at half size. { x, y, w, h } from its corner. */
function drawGlow(badge, hat, snow) {
    const { h } = badge, pad = Math.ceil(GLOW_PAD * h), w = Math.ceil((badge.w + 2 * pad) / 2), tall = Math.ceil((h + 2 * pad) / 2);
    const mask = new Canvas(w, tall), canvas = new Canvas(w, tall);
    const coverage = (image, x, y) => x >= 0 && y >= 0 && x < image.w && y < image.h ? image.d[(y * image.w + x) * 4 + 3] : 0;
    const mean = (image, x, y) => (coverage(image, x, y) + coverage(image, x + 1, y) + coverage(image, x, y + 1) + coverage(image, x + 1, y + 1)) / 4;
    for (let y = 0; y < tall; y++) for (let x = 0; x < w; x++) mask.d[(y * w + x) * 4 + 3] = mean(badge, 2 * x - pad, 2 * y - pad);
    const wide = blurMask(mask, h * 0.08), near = blurMask(mask, Math.max(0.5, h * 0.022));
    for (let y = 0; y < tall; y++) for (let x = 0; x < w; x++) {
        const at = y * w + x, bx = 2 * x - pad, by = 2 * y - pad;
        const covered = Math.max(mask.d[at * 4 + 3], hat ? mean(hat.image, bx - hat.x, by - hat.y) : 0, snow ? mean(snow.image, bx, by - snow.y) : 0) / 255;
        const strength = Math.min(1, (wide[at] * 0.8 + near[at] * 0.55) / 255) * (1 - covered);
        canvas.d.set(GLOW, at * 4);
        canvas.d[at * 4 + 3] = Math.round(255 * strength);
    }
    return { image: canvas, x: -pad, y: -pad, w: 2 * w, h: 2 * tall };
}

/**
 * The glow on its way: 'leave', drawn back from the right end to the left, or 'ignite', catching fire at the stripes and
 * running to the right behind a hot front. part 0 to 1.
 */
function glowOnTheWay({ image }, way, part, ms) {
    const { w, h, d } = image, out = Buffer.alloc(w * h * 4), leaving = way === 'leave';
    const front = leaving ? (1 - 1.25 * part) * w : (1.4 * part - 0.12) * w, soft = (leaving ? 0.22 : 0.16) * w;
    for (let x = 0; x < w; x++) {
        const reach = Math.max(0, Math.min(1, (front - x) / soft + (leaving ? 1 : 0)));
        const away = (x - front + (leaving ? -0.1 : 0.05) * w) / ((leaving ? 0.05 : 0.07) * w);
        const flame = leaving ? 0 : 0.75 + 0.25 * Math.sin(ms / 31 + x * 0.55) * Math.sin(ms / 47 + x * 0.21);
        const hot = Math.exp(-away * away) * (leaving ? 0.5 * reach : flame), strength = leaving ? Math.min(1, reach + hot) : reach + 1.1 * hot;
        if (strength < 0.01) continue;
        const mix = leaving ? 0 : Math.min(1, hot * 1.1), color = [GLOW[0] + (255 - GLOW[0]) * mix, GLOW[1] + (196 - GLOW[1]) * mix, GLOW[2] + (110 - GLOW[2]) * mix];
        for (let y = 0; y < h; y++) {
            const at = (y * w + x) * 4;
            if (!d[at + 3]) continue;
            out[at] = color[0]; out[at + 1] = color[1]; out[at + 2] = color[2];
            out[at + 3] = Math.min(255, d[at + 3] * strength);
        }
    }
    return out;
}

/** How bright the glow is at a moment: a slow breath. */
function breath(ms) {
    return BREATH_LOW + (1 - BREATH_LOW) * (0.5 - 0.5 * Math.cos(2 * Math.PI * ms / BREATH_MS));
}

/** The streaks' place, from the badge's corner; the first stripe leans, so they reach in over the badge's own corner. */
function streakBox(h) {
    return { x: -Math.ceil(LONGEST * h), y: 0, w: Math.ceil((LONGEST + SLANT) * h), h };
}

/** strength 0 to 1. */
function drawStreaks(h, ms, strength) {
    const box = streakBox(h), canvas = new Canvas(box.w, box.h), steps = 14, thick = Math.max(1.2, h * 0.04);
    for (let line = 0; line < LINES; line++) {
        const run = fraction(line * 0.618034 + ms / 1000 * RUNS_PER_SECOND), y = h * (0.07 + 0.105 * line);
        const right = (h - y) * SLANT - 0.1 * h - run * 0.4 * h - box.x, length = h * (0.6 + 0.8 * fraction(line * 0.37));
        for (let step = 0; step < steps; step++) {
            const alpha = Math.round(255 * strength * Math.pow(1 - step / steps, 0.8) * (1 - 0.6 * run));
            if (alpha > 0) canvas.fillRect(right - length * (step + 1) / steps, y, length / steps, thick, COLORS[line % 3].concat(alpha));
        }
    }
    return canvas;
}

module.exports = { drawGlow, glowOnTheWay, LEAVE_MS, IGNITE_MS, breath, streakBox, drawStreaks, RUN_MS };
