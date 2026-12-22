'use strict';

const { Canvas } = require('./kit/canvas');
const { smooth } = require('./kit/indicators');
const { downsample } = require('./badge-overlay');

/**
 * snow-cap.js - snow lying on every edge of the badge that faces up, also inside the letters. Drawn three times larger
 * and made smaller. { image, y }: its place from the badge's corner; image has the badge's width.
 */
const TIMES = 3, FULL = 0.088, ROOM = 0.16;     // depth of the snow and the room above, of the badge's height
const fraction = value => value - Math.floor(value);
const hash = n => fraction(Math.sin(n * 127.1 + 3.7) * 43758.5453);
function noise(x) {
    const cell = Math.floor(x), u = smooth(x - cell);
    return hash(cell) * (1 - u) + hash(cell + 1) * u;
}

/** The upward edges as runs of neighbouring columns: { x, tops: [y, ...] }. */
function ledges(badge, free) {
    const { w, h, d } = badge, solid = (x, y) => y >= 0 && y < h && d[(y * w + x) * 4 + 3] > 127;
    const runs = [];
    let open = [];
    for (let x = 0; x < w; x++) {
        const next = [];
        for (let y = 0; y < h; y++) {
            if (!solid(x, y) || solid(x, y - 1)) continue;
            let room = 0;
            while (room < free && !solid(x, y - 1 - room)) room++;
            if (room < free) continue;
            const run = open.find(item => !next.includes(item) && Math.abs(item.tops[item.tops.length - 1] - y) <= 1);
            if (run) { run.tops.push(y); next.push(run); } else { const fresh = { x, tops: [y] }; runs.push(fresh); next.push(fresh); }
        }
        open = next;
    }
    return runs;
}

/** hat: { left, right } from the badge's left edge, where the hat already covers the top; or null. */
function snowCap(master, width, height, hat) {
    const badge = downsample(master, width * TIMES, height * TIMES), h = height * TIMES, above = Math.ceil(ROOM * height) * TIMES;
    const canvas = new Canvas(badge.w, badge.h + above), full = FULL * h;
    for (const { x, tops } of ledges(badge, Math.round(0.09 * h))) {
        const length = tops.length;
        if (length < 0.1 * h) continue;
        for (let index = 0; index < length; index++) {
            const column = x + index, top = tops[index];
            if (hat && column > hat.left * TIMES && column < hat.right * TIMES && top < 0.2 * h) continue;
            const end = Math.min(index + 0.5, length - index - 0.5);
            const depth = full * (0.62 + 0.55 * noise(column / (0.13 * h) + tops[0])) * Math.sqrt(Math.min(1, end / (1.5 * full))) * Math.min(1, length / (0.35 * h) + 0.35);
            const from = top - 0.8 * depth, to = top + depth * (0.18 + 0.5 * Math.pow(noise(column / (0.075 * h) + 40), 2));
            for (let y = Math.max(-above, Math.floor(from)); y <= to; y++) {
                const cover = Math.min(1, y + 1 - from, to - y + 1), under = Math.max(0, ((y - from) / (to - from) - 0.55) / 0.45);
                if (cover > 0) canvas._blend(column, y + above, [250 - 62 * under, 252 - 42 * under, 255 - 14 * under, 255], cover);
            }
        }
    }
    return { image: downsample(canvas, width, height + above / TIMES), y: -above / TIMES };
}

module.exports = { snowCap };
