'use strict';

/**
 * arrival-flag.js - the chequered flag that takes the arrival time's place over the last metres.
 *
 *   drawArrival(cv, metres, arrived, ms, w, h)   a label in the middle of w x h: the waving flag and the distance, or `arrived`
 */
const { labelCard, labelText, labelWidth } = require('./oem-label');
const NEAR = 500;               // metres left
const WAVE_MS = 1070, FRAME_MS = 120;
const COLUMNS = 6, ROWS = 4, CELL_W = 4.6, CELL_H = 4, STRIPS = 4;

function drawFlag(cv, x, y, ms) {
    cv.fillRect(x, y, 1.8, ROWS * CELL_H + 9, [230, 234, 238, 255]);
    const strips = COLUMNS * STRIPS, w = CELL_W / STRIPS;
    for (let strip = 0; strip < strips; strip++) {
        const u = strip / strips, turn = 5 * u - 2 * Math.PI * (ms % WAVE_MS) / WAVE_MS;
        const lift = Math.sin(turn) * 2.3 * u, light = 0.89 - 0.11 * Math.cos(turn);
        for (let row = 0; row < ROWS; row++) {
            const grey = Math.round(((Math.floor(strip / STRIPS) + row) % 2 ? 235 : 26) * light);
            cv.fillRect(x + 1.8 + strip * w, y + 1 + lift + row * CELL_H, w + 0.12, CELL_H + 0.1, [grey, grey, grey, 255]);
        }
    }
}

const roundMetres = metres => Math.round(metres / 10) * 10 + ' m';

function drawArrival(cv, metres, arrived, ms, w, h, card = true) {
    const size = 18, text = arrived || roundMetres(metres), flag = COLUMNS * CELL_W + 2, gap = 12;
    const width = Math.min(w, Math.ceil(flag + gap + labelWidth(cv, text, size)) + 24), height = Math.min(h - 2, 34);
    const left = (w - width) / 2, middle = h / 2;
    if (card) labelCard(cv, left, middle - height / 2, width, height);
    drawFlag(cv, left + 12, middle - 12, ms);
    labelText(cv, text, left + 12 + flag + gap + labelWidth(cv, text, size) / 2, middle + size * 0.36, size, { unit: arrived ? '#ffffff' : card ? undefined : [206, 215, 221, 255], halo: card ? undefined : [0, 0, 0, 150] });
}

module.exports = { drawArrival, roundMetres, NEAR, FRAME_MS };
