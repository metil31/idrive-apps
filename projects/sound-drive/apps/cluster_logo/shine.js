'use strict';

/**
 * shine.js - a band of light running once over the badge's letters and stripes.
 *   shineFrame(overlay, badge, hat, pad, part)   the badge's rectangle of the overlay with the band at part (0 to 1)
 * With stripes, the light climbs through the coloured stripes alone.
 */
const SHINE_MS = 1000, STRIPES_MS = 1700;
const COLORED = 22;             // channels this far apart: a stripe (or the edge between two), not a grey letter

function shineFrame(overlay, badge, hat, pad, part, strength = 0.8, stripes = false) {
    const { w, h } = badge, out = Buffer.alloc(w * h * 4);
    const centre = (part * 1.7 - 0.35) * w, spread = h * 0.42;
    for (let y = 0; y < h; y++) {
        const from = ((pad + y) * overlay.w + pad) * 4;
        out.set(overlay.d.subarray(from, from + w * 4), y * w * 4);
        for (let x = 0; x < w; x++) {
            const alpha = badge.d[(y * w + x) * 4 + 3];
            if (!alpha) continue;
            const at = (y * w + x) * 4;
            if (stripes) {
                const red = badge.d[at], green = badge.d[at + 1], blue = badge.d[at + 2];
                if (Math.max(red, green, blue) - Math.min(red, green, blue) < COLORED) continue;
            }
            const distance = stripes ? (y - (1.45 - 1.9 * part) * h) / (0.2 * h) : (x + y * 0.58 - centre) / spread;
            if (distance > 2.2 || distance < -2.2) continue;
            if (hat) {
                const hx = x - hat.x, hy = y - hat.y;
                if (hx >= 0 && hy >= 0 && hx < hat.image.w && hy < hat.image.h && hat.image.d[(hy * hat.image.w + hx) * 4 + 3] > 20) continue;
            }
            const light = Math.exp(-distance * distance) * strength * alpha / 255;
            for (let channel = 0; channel < 3; channel++) out[at + channel] += (255 - out[at + channel]) * light;
        }
    }
    return out;
}

module.exports = { shineFrame, SHINE_MS, STRIPES_MS };
