'use strict';

const { Canvas } = require('./kit/canvas');
const { blurMask } = require('./blur');

/**
 * boost.js - what the badge gets in XtraBoost (the glow in other modes too, when chosen): a glow round its letters, in
 * a picture over the badge's with the letters left out, in red, blue or the three M colours from left to right, and streaks in the M colours running off its left side.
 */
const RED = [238, 36, 44], LIGHT_BLUE = [70, 165, 255], DARK_BLUE = [45, 85, 235];
// each glow's colours along the badge, and the front of its fire
const GLOWS = {
    red: { along: [[0, RED]], fire: [255, 196, 110] },
    blue: { along: [[0, [35, 110, 255]]], fire: [190, 228, 255] },
    m: { along: [[0.3, LIGHT_BLUE], [0.42, DARK_BLUE], [0.6, DARK_BLUE], [0.74, RED]], fire: [255, 240, 225] },
};
const GLOW_PAD = 0.6;
const BREATH_MS = 2600, BREATH_LOW = 0.45;
const COLORS = [[90, 170, 240], [68, 102, 200], [238, 67, 82]];
const LINES = 9, LONGEST = 3, SLANT = 0.58, FAST_KMH = 130;
const LEAVE_MS = 900, IGNITE_MS = 1300;
const RUN_MS = 1500;
const fraction = value => value - Math.floor(value);

/** The glow's colour at u, 0 at the badge's left edge and 1 at its right. */
function glowColor(look, u) {
    const { along } = GLOWS[look] || GLOWS.red;
    const next = along.findIndex(([at]) => at > u);
    if (next < 0) return along[along.length - 1][1];
    if (!next) return along[0][1];
    const [from, a] = along[next - 1], [to, b] = along[next], part = (u - from) / (to - from);
    return a.map((value, index) => Math.round(value + (b[index] - value) * part));
}

/** badge: the letters at their size on screen; hat: hatFor() or null; snow: snowCap() or null. gain: how strong it is. Drawn at half size. { x, y, w, h } from its corner. */
function drawGlow(badge, hat, snow, look = 'red', gain = 1) {
    const { h } = badge, pad = Math.ceil(GLOW_PAD * h), w = Math.ceil((badge.w + 2 * pad) / 2), tall = Math.ceil((h + 2 * pad) / 2);
    const mask = new Canvas(w, tall), canvas = new Canvas(w, tall);
    const coverage = (image, x, y) => x >= 0 && y >= 0 && x < image.w && y < image.h ? image.d[(y * image.w + x) * 4 + 3] : 0;
    const mean = (image, x, y) => (coverage(image, x, y) + coverage(image, x + 1, y) + coverage(image, x, y + 1) + coverage(image, x + 1, y + 1)) / 4;
    for (let y = 0; y < tall; y++) for (let x = 0; x < w; x++) mask.d[(y * w + x) * 4 + 3] = mean(badge, 2 * x - pad, 2 * y - pad);
    const colors = Array.from({ length: w }, (_, x) => glowColor(look, (2 * x + 1 - pad) / badge.w));
    const wide = blurMask(mask, h * 0.08), near = blurMask(mask, Math.max(0.5, h * 0.022));
    for (let y = 0; y < tall; y++) for (let x = 0; x < w; x++) {
        const at = y * w + x, bx = 2 * x - pad, by = 2 * y - pad;
        const covered = Math.max(mask.d[at * 4 + 3], hat ? mean(hat.image, bx - hat.x, by - hat.y) : 0, snow ? mean(snow.image, bx, by - snow.y) : 0) / 255;
        const strength = Math.min(1, gain * (wide[at] * 0.8 + near[at] * 0.55) / 255) * (1 - covered);
        canvas.d.set(colors[x], at * 4);
        canvas.d[at * 4 + 3] = Math.round(255 * strength);
    }
    return { image: canvas, fire: (GLOWS[look] || GLOWS.red).fire, x: -pad, y: -pad, w: 2 * w, h: 2 * tall };
}

/**
 * The glow on its way: 'leave', drawn back from the right end to the left, or 'ignite', catching fire at the stripes and
 * running to the right behind a hot front. part 0 to 1.
 */
function glowOnTheWay({ image, fire }, way, part, ms) {
    const { w, h, d } = image, out = Buffer.alloc(w * h * 4), leaving = way === 'leave';
    const front = leaving ? (1 - 1.25 * part) * w : (1.4 * part - 0.12) * w, soft = (leaving ? 0.22 : 0.16) * w;
    for (let x = 0; x < w; x++) {
        const reach = Math.max(0, Math.min(1, (front - x) / soft + (leaving ? 1 : 0)));
        const away = (x - front + (leaving ? -0.1 : 0.05) * w) / ((leaving ? 0.05 : 0.07) * w);
        const flame = leaving ? 0 : 0.75 + 0.25 * Math.sin(ms / 31 + x * 0.55) * Math.sin(ms / 47 + x * 0.21);
        const hot = Math.exp(-away * away) * (leaving ? 0.5 * reach : flame), strength = leaving ? Math.min(1, reach + hot) : reach + 1.1 * hot;
        if (strength < 0.01) continue;
        const mix = leaving ? 0 : Math.min(1, hot * 1.1);
        for (let y = 0; y < h; y++) {
            const at = (y * w + x) * 4;
            if (!d[at + 3]) continue;
            for (let channel = 0; channel < 3; channel++) out[at + channel] = d[at + channel] + (fire[channel] - d[at + channel]) * mix;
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

/** 0 to 1: how fast the car goes, for the streaks. */
const paceOf = kmh => Math.max(0, Math.min(1, kmh / FAST_KMH));
/** How many times a second they run by. */
const runsAt = pace => 0.45 + 2 * pace;

/** Short and faint at a walk, long at speed. runs: how often they have run by so far; pace and strength 0 to 1. */
function drawStreaks(h, runs, strength, pace) {
    const box = streakBox(h), canvas = new Canvas(box.w, box.h), steps = 18, light = strength * (0.55 + 0.45 * pace), thick = Math.max(1.2, h * 0.04);
    for (let line = 0; line < LINES; line++) {
        const run = fraction(line * 0.618034 + runs), y = h * (0.07 + 0.105 * line);
        const right = (h - y) * SLANT - 0.1 * h - run * (0.25 + 0.55 * pace) * h - box.x, length = h * (0.22 + 1.45 * pace) * (0.6 + 0.8 * fraction(line * 0.37));
        for (let step = 0; step < steps; step++) {
            const alpha = Math.min(255, Math.round(255 * light * Math.pow(1 - step / steps, 0.8) * (1 - 0.6 * run)));
            if (alpha > 0) canvas.fillRect(right - length * (step + 1) / steps, y, length / steps, thick, COLORS[line % 3].concat(alpha));
        }
    }
    return canvas;
}

module.exports = { GLOWS: Object.keys(GLOWS), glowColor, drawGlow, glowOnTheWay, LEAVE_MS, IGNITE_MS, breath, streakBox, drawStreaks, paceOf, runsAt, RUN_MS };
