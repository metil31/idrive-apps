'use strict';
/**
 * next-sign.js - the next limit, as BMW's iDrive 8 shows it: a smaller black sign with a white ring above the current
 * one, partly behind it, and the distance in a dark label beside it. Node 8.
 *
 *   nextFrame({ limit: 80, text: '300 m' }, size, left)  -> { w, h, dx, dy, px }   (dx, dy: its place from the sign's
 *   top left corner; left: the label on the sign's left, where the display's right edge leaves no room)
 */
const { Canvas, ScaledCanvas } = require('./kit/canvas');
const { TEXTURE_SCALE, label, WHITE, UNIT } = require('./sign');

const DISC = '#000000', OUTSIDE = [0, 0, 0, 190];
let measure = null;

function geometry(size, left) {
    const d = Math.round(size * 0.78), overlap = Math.round(size * 0.17), h = Math.round(size * 0.5), ts = size * 0.26;
    if (!measure) measure = new Canvas(1, 1);
    const num = Math.ceil(measure.textWidth('300', ts, { literal: true, font: 'bold' }));
    const unit = Math.ceil(measure.textWidth('m', ts * 1.15, { literal: true, font: 'light' }));
    const end = Math.round(size * 0.08), from = Math.round(d / 2);                // the label starts under the disc
    const w = Math.max(Math.round(size * 1.33) + from, d + Math.round(size * 0.12) + num + unit + end);
    return { d, h, ts, num, unit, end, from, w, dx: Math.round((size - d) / 2) - (left ? w - d : 0), dy: overlap - d };
}

function nextFrame(next, size, left) {
    const g = geometry(size, left), c = new ScaledCanvas(g.w, g.d, TEXTURE_SCALE), r = g.d / 2;
    const cx = left ? g.w - r : r, top = Math.round(g.d * 0.065), base = top + g.h / 2 + g.ts * 0.36;
    const [number, unit] = next.text.split(' '), st = { literal: true };
    label(c, left ? 0 : g.from, top, g.w - g.from, g.h, !left);
    // number and unit end at the label's outer end; mirrored, they start there
    const split = left ? g.end + g.num : g.w - g.end - g.unit;
    c.text(number, split, base, g.ts, WHITE, Object.assign({ align: 'right', font: 'bold' }, st));
    c.text(unit, split + g.ts * 0.04, base, g.ts * 1.15, UNIT, Object.assign({ font: 'light' }, st));
    c.circle(cx, r, r, OUTSIDE);
    c.circle(cx, r, r - 1, WHITE);
    c.circle(cx, r, (r - 1) * 0.83, DISC);
    const t = String(next.limit), sz = r * (t.length >= 3 ? 0.76 : 0.94);
    c.text(t, cx, r + sz * 0.33, sz, WHITE, Object.assign({ align: 'center', font: 'bold' }, st));
    const px = c.canvas.d;
    return { w: g.w, h: g.d, dx: g.dx, dy: g.dy, px: Buffer.from(px.buffer, px.byteOffset, px.length) };
}

module.exports = { nextFrame, geometry };
