'use strict';
/**
 * sign.js - the speed limit sign. Node 8.
 *
 *   drawSign(60, { size: 96, inferred, over, camera: '350 m' })  -> { w, h, px (straight-alpha RGBA Buffer), key }
 *   paintSign(surface, cx, cy, r, 60, { inferred, over })  on a kit canvas.js Canvas or record.js Recorder (the page)
 *
 * The look of BMW's iDrive 8 signs. The European sign: a white disc, a red ring, the limit in black. A limit that is only the road's default (no
 * limit tagged on the map) has a grey ring and a grey dot under the number, so it reads as a guess. Over the limit
 * (the threshold set): the disc turns red and the number white. No limit known (limit null): three dashes in a grey
 * ring, as BMW's Speed Limit Info shows then. A speed camera ahead (opts.camera, its distance): a dark label tucked behind
 * the sign's right edge, as one with it: a camera and the distance (red when over the limit);
 * the picture is then wider than tall, the sign at its left. Outside the shapes everything is transparent (on the
 * HUD, black and transparent are both see-through).
 */
const { Canvas, ScaledCanvas } = require('./kit/canvas');

const TEXTURE_SCALE = 2;
const RED = '#c8101e', GREY = '#8a9099', WHITE = '#f5f5f5', BLACK = '#141414';
const LABEL = '#141617', EDGE = [96, 106, 110], UNIT = '#8b979b';
const INNER = 0.77;                 // the ring's inner edge, of the sign's radius

/** A dark label with square corners and a thin light line along its top and bottom that fades out towards the disc. */
function label(c, x, y, w, h, discLeft, fill) {
    c.fillRect(x, y, w, h, fill || LABEL);
    const line = Math.max(1, h * 0.03), steps = 24, k = c.k || 1;
    const at = (i) => Math.round((x + i * w / steps) * k) / k;          // whole pixels: no gaps between the steps
    for (let i = 0; i < steps; i++) {
        const u = (discLeft ? i + 1 : steps - i) / steps, col = EDGE.concat(Math.round(255 * Math.min(1, u * 1.3)));
        c.fillRect(at(i), y, at(i + 1) - at(i), line, col);
        c.fillRect(at(i), y + h - line, at(i + 1) - at(i), line, col);
    }
}

function paintSign(c, cx, cy, r, limit, opts) {
    const o = opts || {};
    if (!limit) {
        // no limit known (as BMW's Speed Limit Info): the sign with three dashes, grey ring (not a sign on the road)
        c.circle(cx, cy, r * 0.9, WHITE);     // (inside the ring: no light fringe)
        c.arc(cx, cy, r * INNER, r, 0, 360, GREY);
        const w = r * 0.3, h = Math.max(2, r * 0.13), gap = r * 0.09, x0 = cx - (3 * w + 2 * gap) / 2;
        for (let i = 0; i < 3; i++) c.fillRect(x0 + i * (w + gap), cy - h / 2, w, h, BLACK);
        return;
    }
    if (o.over) {
        c.circle(cx, cy, r, RED);
        c.arc(cx, cy, r * 0.8, r * 0.85, 0, 360, WHITE);
    } else {
        c.circle(cx, cy, r * 0.9, WHITE);
        c.arc(cx, cy, r * INNER, r, 0, 360, o.inferred ? GREY : RED);
    }
    const t = String(limit), sz = r * (t.length >= 3 ? 0.72 : 0.92);
    c.text(t, cx, cy + sz * 0.36, sz, o.over ? WHITE : BLACK, { literal: true, font: 'bold', align: 'center' });
    if (o.inferred && !o.over) c.circle(cx, cy + r * 0.56, Math.max(2, r * 0.07), GREY);
}

/** A camera (body, lens, the flash on top) centred at cx, cy, s wide, in colour col on a background bg. */
function camGlyph(c, cx, cy, s, col, bg) {
    const w = s, h = s * 0.62, x = cx - w / 2, y = cy - h / 2 + s * 0.06;
    c.roundRect(x + w * 0.16, y - s * 0.14, w * 0.3, s * 0.18, s * 0.05, col);
    c.roundRect(x, y, w, h, s * 0.12, col);
    c.circle(cx, y + h / 2, h * 0.34, bg);
    c.circle(cx, y + h / 2, h * 0.2, col);
}

/** The pill's parts for a sign of this size: its height, the glyph's width, the text's size and where they start. */
function pill(size) {
    const h = Math.round(size * 0.5), g = h * 0.72;
    return { h, y: Math.round((size - h) / 2), x: Math.round(size * 0.5), g, gx: size + 2 + g * 0.7, ts: h * 0.56 };
}
let measure = null;
/** The width of the picture: the sign alone, or with the camera pill (one width for every distance: sized for the
 * widest, "400 m", so the picture keeps its size while the distance counts down). */
function signWidth(size, camera) {
    if (!camera) return size;
    const P = pill(size);
    if (!measure) measure = new Canvas(1, 1);
    const tw = measure.textWidth('400 m', P.ts, { literal: true, font: 'bold' });
    return Math.ceil(P.gx + P.g * 0.62 + 2 + tw + P.h * 0.38);
}

/** opts.pillLeft: the pill runs to the sign's left (the sign at the picture's right end), e.g. clear of the car's
 * arrow on the phone map. */
function drawSign(limit, opts) {
    const o = opts || {};
    const size = Math.max(32, Math.round(o.size || 96)), W = signWidth(size, o.camera), c = new ScaledCanvas(W, size, TEXTURE_SCALE);
    const left = !!(o.camera && o.pillLeft), sx = left ? W - size / 2 : size / 2;
    if (o.camera) {
        // the pill: from under the sign's inner half to the picture's far edge, 64 % of the sign's height; the camera
        // next to the sign, the distance after it
        const P = pill(size), fill = o.over ? RED : LABEL, ink = WHITE;
        const ts = { literal: true, font: 'bold' }, text = String(o.camera);
        if (left) {
            label(c, 0, P.y, W - P.x, P.h, false, fill);
            const gx = W - P.gx;
            camGlyph(c, gx, size / 2, P.g, ink, fill);
            c.text(text, gx - P.g * 0.62 - 2, size / 2 + P.ts * 0.36, P.ts, ink, Object.assign({ align: 'right' }, ts));
        } else {
            label(c, P.x, P.y, W - P.x, P.h, true, fill);
            camGlyph(c, P.gx, size / 2, P.g, ink, fill);
            c.text(text, P.gx + P.g * 0.62 + 2, size / 2 + P.ts * 0.36, P.ts, ink, ts);
        }
    }
    paintSign(c, sx, size / 2, size / 2 - 1.5, limit, o);
    if (o.demo) {
        const labelSize = size * 0.16;
        c.roundRect(sx - size * 0.26, size * 0.72, size * 0.52, size * 0.20, size * 0.1, BLACK);
        c.text('DEMO', sx, size * 0.875, labelSize, WHITE, { literal: true, font: 'bold', align: 'center' });
    }
    const pixels = c.canvas.d;
    return { w: W, h: size, px: Buffer.from(pixels.buffer, pixels.byteOffset, pixels.length),
        key: [limit, size, !!o.inferred, !!o.over, !!o.demo, o.camera || '', left ? 'L' : 'R'].join(':') };
}

module.exports = { drawSign, paintSign, signWidth, label, TEXTURE_SCALE, RED, WHITE, BLACK, UNIT, INNER };
