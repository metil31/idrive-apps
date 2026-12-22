'use strict';

/**
 * song-card.js - the song's card, the same on the HUD and the cluster: the cover, title and artist over a breath of the
 * cover's colour, and a thin line that fills as the song plays. On the cluster a fine shadow keeps the text clear of the map.
 *
 *   const plan = planCard(track, look)          where everything goes; look.hold: the cover's place, cover or not
 *   paintGround(cv, plan, cover, look)          what stays: background, cover, artist, the line's rest
 *   paintTitle(cv, plan, strip, scroll, look)   strip: titleStrip(), for a title that rolls
 *   paintLine(cv, plan, part, look)             part 0 to 1, or null: not known, the line is whole
 * look: color, tint [r, g, b] or null; boost 0 to 1, the line in the M colours; shift, coverIn, shade (the cluster).
 */
const { Canvas } = require('./kit/canvas');
const W = 200, H = 56, SIDE = 44, GAP = 10, EDGE = 8;
const TITLE = 18, ARTIST = 15;
const TITLE_STYLE = { font: 'bold', literal: true }, ARTIST_STYLE = { font: 'label', literal: true };
const TINT = 18, LINE_REST = [163, 173, 178, 70], LINE_Y = H - 3;
const STRIPES = [[90, 170, 240], [68, 102, 200], [238, 67, 82]];
const SHADE = [[1, 1, 107], [-0.5, 0.5, 56], [0.5, -0.5, 56], [0, 1.5, 51]];
const ROLL_GAP = 40;
const BANDS = { title: { y: 3, h: 27 }, line: { y: LINE_Y, h: 3 } };
const ruler = new Canvas(1, 1);
const widthOf = (text, size, style) => ruler.textWidth(text, size, style);

function fitText(text, size, width, style) {
    if (widthOf(text, size, style) <= width) return text;
    const chars = Array.from(text);
    let lo = 0, hi = chars.length;
    while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (widthOf(chars.slice(0, mid).join('') + '...', size, style) <= width) lo = mid;
        else hi = mid - 1;
    }
    return chars.slice(0, lo).join('').replace(/\s+$/, '') + '...';
}

function planCard(track, hold) {
    const beside = hold ? SIDE + GAP : 0, room = W - 16 - beside, natural = widthOf(track.title, TITLE, TITLE_STYLE);
    const title = fitText(track.title, TITLE, room, TITLE_STYLE), artist = track.artist ? fitText(track.artist, ARTIST, room, ARTIST_STYLE) : '';
    const titleWidth = widthOf(title, TITLE, TITLE_STYLE), artistWidth = artist ? widthOf(artist, ARTIST, ARTIST_STYLE) : 0;
    const long = natural > room, width = long ? room : Math.max(titleWidth, artistWidth), left = (W - beside - width) / 2, x = left + beside;
    // without a cover both lines stand in the middle
    const middle = own => hold || long ? x : x + (width - own) / 2;
    return { full: track.title, title, artist, natural, long, width, left, x, titleX: middle(titleWidth), artistX: middle(artistWidth), titleY: artist ? 22 : 32 };
}

function text(cv, value, x, y, size, color, style, shade) {
    if (shade) for (const [dx, dy, alpha] of SHADE) cv.text(value, x + dx, y + dy, size, [4, 8, 12, alpha], style);
    cv.text(value, x, y, size, color, style);
}

function paintGround(cv, plan, cover, look) {
    const { left, x, width, artist } = plan, top = (H - SIDE) / 2;
    if (look.tint) {
        const from = Math.max(0, Math.round(left - 8)), to = Math.min(W, left + (x - left) + width + 8), steps = Math.ceil((to - from) / 2);
        for (let step = 0; step < steps; step++) {
            const u = (step + 0.5) / steps, alpha = Math.round(TINT * Math.min(1, 5 * Math.min(u, 1 - u)));
            cv.fillRect(from + 2 * step, 0, 2, H, look.tint.concat(alpha));
        }
    }
    if (cover) {
        const at = Math.round(left);
        if (look.shade) cv.fillRect(at + 1, top + 1, SIDE, SIDE, [4, 8, 12, 107]);
        cv.drawImage(cover.data, cover.width, cover.height, at, top, SIDE, SIDE);
        if (look.coverIn < 1) cv.fillRect(at, top, SIDE, SIDE, [14, 18, 22, Math.round(255 * (1 - look.coverIn))]);
    }
    if (artist) text(cv, artist, plan.artistX + (look.shift || 0), 43, ARTIST, '#dce7f4', ARTIST_STYLE, look.shade);
}

/** The whole title once, for rolling: cut out of it for each picture instead of writing it again. */
function titleStrip(cv, plan, look) {
    const strip = new cv.constructor(Math.ceil(plan.natural) + 4, BANDS.title.h, cv.k || 1).clear();
    text(strip, plan.full, 2, plan.titleY - BANDS.title.y, TITLE, '#ffffff', TITLE_STYLE, look.shade);
    return strip.canvas || strip;
}

function paintTitle(cv, plan, strip, scroll, look) {
    if (scroll === null || !strip) {
        text(cv, plan.title, plan.titleX + (look.shift || 0), plan.titleY, TITLE, '#ffffff', TITLE_STYLE, look.shade);
        return;
    }
    const k = cv.k || 1, to = cv.canvas || cv, round = Math.round((plan.natural + ROLL_GAP) * k), edge = EDGE * k;
    const from = Math.round(plan.x * k), columns = Math.round(plan.width * k), start = Math.round((scroll + 2) * k), top = Math.round(BANDS.title.y * k);
    for (let column = 0; column < columns; column++) {
        const at = (start + column) % round;
        if (at >= strip.w) continue;
        const inside = Math.min(1, (columns - column) / edge, scroll > 0 ? (column + 1) / edge : 1);
        for (let row = 0; row < strip.h; row++) {
            const pixel = (row * strip.w + at) * 4, alpha = strip.d[pixel + 3];
            if (alpha) to._blend(from + column, top + row, [strip.d[pixel], strip.d[pixel + 1], strip.d[pixel + 2], alpha], inside);
        }
    }
}

function paintLine(cv, plan, part, look) {
    if (!look.color) return;
    const { x, width } = plan, played = width * (part === null ? 1 : part), boost = look.boost || 0;
    if (look.shade) cv.fillRect(x + 0.5, LINE_Y + 1, width, 2, [4, 8, 12, 90]);
    cv.fillRect(x, LINE_Y, width, 2, LINE_REST);
    STRIPES.forEach((stripe, index) => {
        const from = width * index / 3, to = Math.min(width * (index + 1) / 3, played);
        if (to > from) cv.fillRect(x + from, LINE_Y, to - from, 2, look.color.map((value, channel) => Math.round(value + (stripe[channel] - value) * boost)).concat(255));
    });
}

module.exports = { W, H, BANDS, ROLL_GAP, fitText, planCard, paintGround, titleStrip, paintTitle, paintLine };
