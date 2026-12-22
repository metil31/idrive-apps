'use strict';
/**
 * next-sign.js - the next limit, as BMW shows it: a smaller sign with a dark ring above the current one, partly behind
 * it, and the distance in a dark label beside it. Node 8.
 *
 *   nextFrame({ limit: 80, text: '300 m' }, size, left)  -> { w, h, dx, dy, px }   (dx, dy: its place from the sign's
 *   top left corner; left: the label on the sign's left, where the display's right edge leaves no room)
 */
const { Canvas, ScaledCanvas } = require('./kit/canvas');
const { TEXTURE_SCALE } = require('./sign');

const RING = '#15181c', DISC = '#f4f5f6', INK = '#111111', LABEL = [38, 43, 49, 225], TEXT = '#ffffff', UNIT = '#a9b0b8';
let measure = null;

function geometry(size, left) {
    const d = Math.round(size * 0.8), overlap = Math.round(size * 0.17), h = Math.round(size * 0.5), ts = h * 0.62;
    if (!measure) measure = new Canvas(1, 1);
    const st = { literal: true, font: 'bold' };
    const num = Math.ceil(measure.textWidth('300', ts, st)), unit = Math.ceil(measure.textWidth(' m', ts * 0.86, st));
    const label = Math.round(d * 0.42) + num + unit + Math.round(h * 0.34);      // from under the disc's edge
    const w = d + label - Math.round(d * 0.28);
    return { d, h, ts, num, label, w, dx: Math.round((size - d) / 2) - (left ? w - d : 0), dy: overlap - d };
}

function nextFrame(next, size, left) {
    const g = geometry(size, left), c = new ScaledCanvas(g.w, g.d, TEXTURE_SCALE), r = g.d / 2;
    const cx = left ? g.w - r : r, top = Math.round(r - g.h * 0.62), base = top + g.h / 2 + g.ts * 0.36;
    const [number, unit] = next.text.split(' '), st = { literal: true, font: 'bold' };
    const lx = left ? 0 : g.w - g.label;
    c.roundRect(lx, top, g.label, g.h, g.h * 0.16, LABEL);
    const x = left ? Math.round(g.h * 0.34) : lx + Math.round(g.d * 0.42);
    c.text(number, x + g.num, base, g.ts, TEXT, Object.assign({ align: 'right' }, st));
    c.text(unit, x + g.num + g.ts * 0.14, base, g.ts * 0.86, UNIT, st);
    c.circle(cx, r, r - 0.5, RING);
    c.circle(cx, r, r * 0.8, DISC);
    const t = String(next.limit), sz = r * (t.length >= 3 ? 0.76 : 0.98);
    c.text(t, cx, r + sz * 0.3, sz, INK, Object.assign({ align: 'center' }, st));
    const px = c.canvas.d;
    return { w: g.w, h: g.d, dx: g.dx, dy: g.dy, px: Buffer.from(px.buffer, px.byteOffset, px.length) };
}

module.exports = { nextFrame, geometry };
