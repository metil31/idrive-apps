'use strict';

/**
 * shine.js - a band of light running once over the badge's letters and stripes.
 *   shineFrame(overlay, badge, hat, pad, part)   the badge's rectangle of the overlay with the band at part (0 to 1)
 */
const SHINE_MS = 1000;

function shineFrame(overlay, badge, hat, pad, part, strength = 0.8) {
    const { w, h } = badge, out = Buffer.alloc(w * h * 4);
    const centre = (part * 1.7 - 0.35) * w, spread = h * 0.42;
    for (let y = 0; y < h; y++) {
        const from = ((pad + y) * overlay.w + pad) * 4;
        out.set(overlay.d.subarray(from, from + w * 4), y * w * 4);
        for (let x = 0; x < w; x++) {
            const alpha = badge.d[(y * w + x) * 4 + 3];
            if (!alpha) continue;
            const distance = (x + y * 0.58 - centre) / spread;
            if (distance > 2.2 || distance < -2.2) continue;
            if (hat) {
                const hx = x - hat.x, hy = y - hat.y;
                if (hx >= 0 && hy >= 0 && hx < hat.image.w && hy < hat.image.h && hat.image.d[(hy * hat.image.w + hx) * 4 + 3] > 20) continue;
            }
            const light = Math.exp(-distance * distance) * strength * alpha / 255, at = (y * w + x) * 4;
            for (let channel = 0; channel < 3; channel++) out[at + channel] += (255 - out[at + channel]) * light;
        }
    }
    return out;
}

module.exports = { shineFrame, SHINE_MS };
