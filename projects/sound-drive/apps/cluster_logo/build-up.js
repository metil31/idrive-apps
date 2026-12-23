'use strict';

/**
 * build-up.js - the badge puts itself together: the three stripes shoot up one after another, the letters follow from
 * left to right behind a thin edge of light, and the shadow comes softly after them.
 *
 *   const next = buildUp(overlay, letters, pad);      next(ms) -> { area, bytes, done }, only the columns that changed
 */

const BUILD_MS = 1500;
const STRIPE_MS = 330, STRIPE_AFTER_MS = 130, LETTERS_AT_MS = 420, LETTERS_MS = 680, SHADOW_AT_MS = 190, SHADOW_MS = 1310;
const COLORED = 40;             // channels this far apart: a stripe, not a grey letter
const SLANT = 0.58;             // the letters' front leans as the stripes do
const limit = value => Math.max(0, Math.min(1, value));
const ease = value => { const part = limit(value); return part * part * (3 - 2 * part); };
const bell = value => Math.exp(-value * value);

/** Which stripe this colour is: 0 light blue, 1 dark blue, 2 red, or -1 for a letter. */
function stripeOf(red, green, blue) {
    if (Math.max(red, green, blue) - Math.min(red, green, blue) < COLORED) return -1;
    return red > blue ? 2 : green > 0.62 * blue ? 0 : 1;
}

/** overlay: the badge's whole picture, letters: the badge alone, pad: where it lies in the picture. */
function buildUp(overlay, letters, pad) {
    const { w, h } = overlay, tall = letters.h, wide = letters.w;
    let sent = 0, striped = 0;
    for (let y = 0; y < tall; y += 2) for (let x = striped; x < wide; x++) {
        const at = (y * wide + x) * 4;
        if (letters.d[at + 3] > 100 && stripeOf(letters.d[at], letters.d[at + 1], letters.d[at + 2]) >= 0) striped = x + 1;
    }
    return ms => {
        const done = ms >= BUILD_MS;
        const front = -0.9 * tall + (wide + 1.6 * tall) * ease((ms - LETTERS_AT_MS) / LETTERS_MS);
        const shadow = -0.9 * tall + (wide + 3.2 * tall) * ease((ms - SHADOW_AT_MS) / SHADOW_MS);
        const stripes = [0, 1, 2].map(stripe => 1.25 * ease((ms - stripe * STRIPE_AFTER_MS) / STRIPE_MS));
        // to the right of these columns nothing has begun; what was finished last time is not sent again
        const right = done ? w : Math.max(1, Math.min(w, Math.ceil(pad + Math.max(shadow, front + SLANT * tall, stripes[0] > 0 ? striped : 0)) + 1));
        const area = { x: Math.min(sent, right - 1), y: 0, w: 0, h };
        area.w = right - area.x;
        const bytes = Buffer.allocUnsafe(area.w * h * 4);
        for (let row = 0, to = 0; row < h; row++) {
            const y = row - pad, up = (tall - y) / tall;
            for (let column = area.x; column < right; column++, to += 4) {
                const from = (row * w + column) * 4, x = column - pad;
                bytes.writeUInt32LE(overlay.d[from] | overlay.d[from + 1] << 8 | overlay.d[from + 2] << 16, to);
                let shown = overlay.d[from + 3], light = 0;
                if (!done && shown) {
                    const at = (y * wide + x) * 4;
                    if (x >= 0 && y >= 0 && x < wide && y < tall && letters.d[at + 3] > 100) {
                        const stripe = stripeOf(letters.d[at], letters.d[at + 1], letters.d[at + 2]);
                        if (stripe >= 0) {
                            const edge = stripes[stripe] - up;
                            shown *= limit(edge / 0.12);
                            if (stripes[stripe] < 1.24) light = bell((edge - 0.1) / 0.09);
                        } else {
                            const edge = front - (x - (tall - y) * SLANT);
                            shown *= limit(edge / (0.3 * tall));
                            light = bell((edge - 0.22 * tall) / (0.1 * tall));
                        }
                        if (light > 0.02) for (let channel = 0; channel < 3; channel++) bytes[to + channel] += (255 - bytes[to + channel]) * light * 0.75;
                    } else {
                        shown *= ease((shadow - x) / (1.3 * tall));
                    }
                }
                bytes[to + 3] = Math.round(shown);
            }
        }
        if (stripes[2] >= 1.24) sent = Math.max(sent, Math.min(w, Math.floor(pad + Math.min(shadow - 1.3 * tall, front - 0.55 * tall))));
        return { area, bytes, done };
    };
}

module.exports = { buildUp, BUILD_MS };
