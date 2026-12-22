'use strict';

/**
 * cover-color.js - what the song's card takes from the album cover, worked out once per picture: the cover made small
 * and its liveliest colour, bright enough for a thin line. A cover without colours gives the labels' grey.
 */
const SIDE = 96, GREY = [163, 173, 178], BRIGHT = 215;
const known = new WeakMap();

/** The middle square of a picture, each pixel the mean of those it stands for. */
function shrink({ data, width, height }) {
    const from = Math.min(width, height), left = (width - from) >> 1, top = (height - from) >> 1, side = Math.min(SIDE, from);
    const out = Buffer.alloc(side * side * 4), step = from / side;
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
        const sum = [0, 0, 0];
        let count = 0;
        for (let row = Math.floor(y * step); row < Math.max(Math.floor(y * step) + 1, Math.floor((y + 1) * step)); row++) {
            for (let col = Math.floor(x * step); col < Math.max(Math.floor(x * step) + 1, Math.floor((x + 1) * step)); col++) {
                const at = ((top + row) * width + left + col) * 4;
                sum[0] += data[at]; sum[1] += data[at + 1]; sum[2] += data[at + 2]; count++;
            }
        }
        const to = (y * side + x) * 4;
        sum.forEach((value, channel) => { out[to + channel] = Math.round(value / count); });
        out[to + 3] = 255;
    }
    return { data: out, width: side, height: side };
}

function liveliest({ data }) {
    const hues = Array.from({ length: 12 }, () => [0, 0, 0, 0]);
    for (let at = 0; at < data.length; at += 4) {
        const r = data[at], g = data[at + 1], b = data[at + 2], most = Math.max(r, g, b), spread = most - Math.min(r, g, b);
        if (spread < 40 || most < 70) continue;
        const hue = most === r ? ((g - b) / spread + 6) % 6 : most === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
        const bin = hues[Math.floor(hue * 2) % 12], weight = spread / 255;
        bin[0] += r * weight; bin[1] += g * weight; bin[2] += b * weight; bin[3] += weight;
    }
    const best = hues.reduce((a, b) => b[3] > a[3] ? b : a);
    if (best[3] * 4 < data.length * 0.004) return GREY;
    const mean = best.slice(0, 3).map(value => value / best[3]), scale = BRIGHT / Math.max(...mean);
    return mean.map(value => Math.round(Math.min(255, value * scale)));
}

function coverLook(image) {
    if (!known.has(image)) {
        const small = shrink(image);
        known.set(image, { small, color: liveliest(small) });
    }
    return known.get(image);
}

module.exports = { coverLook, GREY };
