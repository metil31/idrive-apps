'use strict';
/**
 * pass-sign.js - the no-overtaking sign, under the speed limit as BMW shows it: a white disc, a red ring, a red car on
 * the left and a black one on the right. Node 8.
 *
 *   passFrame(size) -> { size, px }     passSize(size): its width for a speed sign of this size
 */
const { ScaledCanvas } = require('./kit/canvas');
const { TEXTURE_SCALE } = require('./sign');

const RED = '#d0021b', WHITE = '#ffffff', BLACK = '#111111';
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

function passFrame(size) {
    const c = new ScaledCanvas(size, size, TEXTURE_SCALE), m = size / 2, r = m - 1;
    c.circle(m, m, r, WHITE);
    c.arc(m, m, r * 0.82, r, 0, 360, RED);
    car(c, m - r * 0.385, m, r * 0.7, RED);
    car(c, m + r * 0.385, m, r * 0.7, BLACK);
    const px = c.canvas.d;
    return { size, px: Buffer.from(px.buffer, px.byteOffset, px.length) };
}

module.exports = { passFrame, passSize };
