'use strict';
/**
 * pass-sign.js - the no-overtaking sign, shown with the speed limit: a white disc, a red ring, a red car on
 * the left and a black one on the right. Node 8.
 *
 *   passFrame(size) -> { size, px }     passSize(size): its width for a speed sign of this size
 *   passFrame(size, ms): where the stretch ends, ms after it: the sign loses its colours and is struck through
 */
const { ScaledCanvas } = require('./kit/canvas');
const { TEXTURE_SCALE, RED, WHITE, BLACK, INNER } = require('./sign');

const passSize = (size) => Math.round(size * 0.84);

/** A car from behind, w wide, its middle at cx, cy. */
function car(c, cx, cy, w, col) {
    const h = w * 0.84, top = cy - h / 2;
    c.quad([[cx - w * 0.27, top], [cx + w * 0.27, top], [cx + w * 0.4, top + h * 0.44], [cx - w * 0.4, top + h * 0.44]], col);
    c.quad([[cx - w * 0.21, top + h * 0.1], [cx + w * 0.21, top + h * 0.1], [cx + w * 0.29, top + h * 0.38], [cx - w * 0.29, top + h * 0.38]], WHITE);
    c.roundRect(cx - w / 2, top + h * 0.4, w, h * 0.42, w * 0.1, col);
    c.roundRect(cx - w * 0.44, top + h * 0.7, w * 0.2, h * 0.3, w * 0.05, col);
    c.roundRect(cx + w * 0.24, top + h * 0.7, w * 0.2, h * 0.3, w * 0.05, col);
    c.circle(cx - w * 0.33, top + h * 0.58, w * 0.065, WHITE);
    c.circle(cx + w * 0.33, top + h * 0.58, w * 0.065, WHITE);
}

const END_MS = 2600, TURN_AT = 200, TURN_MS = 500;
const STROKES = 5, STROKE = [28, 30, 32, 255];
const smooth = (u) => { u = Math.max(0, Math.min(1, u)); return u * u * (3 - 2 * u); };

/** The end sign: the greys of its colours, then the strokes from top right to bottom left. */
function strike(c, m, r, part) {
    const d = c.canvas.d;
    for (let at = 0; at < d.length; at += 4) {
        if (!d[at + 3]) continue;
        const grey = 0.3 * d[at] + 0.59 * d[at + 1] + 0.11 * d[at + 2], to = grey > 200 ? grey : Math.max(135, grey);
        for (let k = 0; k < 3; k++) d[at + k] += (to - d[at + k]) * part;
    }
    const reach = r * 0.58, step = r * 0.1;
    for (let i = 0; i < STROKES; i++) {
        const o = (i - (STROKES - 1) / 2) * step, x = m + reach + o, y = m - reach + o;
        c.line(x, y, x - 2 * reach * part, y + 2 * reach * part, Math.max(1, r * 0.055), STROKE);
    }
}

function passFrame(size, ended) {
    const c = new ScaledCanvas(size, size, TEXTURE_SCALE), m = size / 2, r = m - 1;
    c.circle(m, m, r * 0.9, WHITE);
    c.arc(m, m, r * INNER, r, 0, 360, RED);
    car(c, m - r * 0.36, m, r * 0.65, RED);
    car(c, m + r * 0.36, m, r * 0.65, BLACK);
    const part = ended === undefined ? 0 : smooth((ended - TURN_AT) / TURN_MS);
    if (part > 0) strike(c, m, r, part);
    const px = c.canvas.d;
    return { size, px: Buffer.from(px.buffer, px.byteOffset, px.length) };
}

module.exports = { passFrame, passSize, END_MS, TURN_MS: TURN_AT + TURN_MS };
