'use strict';

/**
 * blur.js - a Gaussian blur of a canvas's alpha: blurMask(mask, sigma) -> Float32Array of 0 to 255, transparent outside.
 * Only the drawn part and its surroundings are worked on. A wide blur is done at half the size, where it takes an eighth
 * of the work and comes out the same to the eye.
 */
const WIDE = 5;                 // sigma from which half the size is enough

function kernelOf(sigma) {
    const radius = Math.ceil(3 * sigma), kernel = new Float32Array(2 * radius + 1);
    let total = 0;
    for (let i = 0; i < kernel.length; i++) total += kernel[i] = Math.exp(-0.5 * Math.pow((i - radius) / sigma, 2));
    return { radius, kernel: kernel.map(weight => weight / total) };
}

/** alpha: one value a pixel. */
function blurPlane(alpha, w, h, sigma) {
    const out = new Float32Array(w * h), { radius, kernel } = kernelOf(sigma);
    let left = w, right = -1, top = h, bottom = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (alpha[y * w + x]) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        bottom = y;
    }
    if (right < 0) return out;
    const from = Math.max(0, left - radius), to = Math.min(w - 1, right + radius), row = new Float32Array(w);
    for (let y = top; y <= bottom; y++) {
        row.fill(0);
        for (let x = left; x <= right; x++) {
            const value = alpha[y * w + x];
            if (!value) continue;
            const first = Math.max(from, x - radius), last = Math.min(to, x + radius);
            for (let at = first; at <= last; at++) row[at] += value * kernel[at - x + radius];
        }
        for (let at = Math.max(0, y - radius); at <= Math.min(h - 1, y + radius); at++) {
            const weight = kernel[at - y + radius], line = at * w;
            for (let x = from; x <= to; x++) out[line + x] += row[x] * weight;
        }
    }
    return out;
}

function blurMask({ w, h, d }, sigma) {
    const alpha = new Float32Array(w * h);
    for (let i = 0; i < alpha.length; i++) alpha[i] = d[i * 4 + 3];
    if (sigma < WIDE) return blurPlane(alpha, w, h, sigma);
    const hw = Math.ceil(w / 2), hh = Math.ceil(h / 2), half = new Float32Array(hw * hh);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) half[(y >> 1) * hw + (x >> 1)] += alpha[y * w + x] / 4;
    const small = blurPlane(half, hw, hh, sigma / 2), out = alpha;
    for (let y = 0; y < h; y++) {
        const sy = Math.max(0, Math.min(hh - 1, y / 2 - 0.25)), y0 = Math.floor(sy), v = sy - y0, a = y0 * hw, b = Math.min(hh - 1, y0 + 1) * hw;
        for (let x = 0; x < w; x++) {
            const sx = Math.max(0, Math.min(hw - 1, x / 2 - 0.25)), x0 = Math.floor(sx), u = sx - x0, x1 = Math.min(hw - 1, x0 + 1);
            out[y * w + x] = (small[a + x0] * (1 - u) + small[a + x1] * u) * (1 - v) + (small[b + x0] * (1 - u) + small[b + x1] * u) * v;
        }
    }
    return out;
}

module.exports = { blurMask };
