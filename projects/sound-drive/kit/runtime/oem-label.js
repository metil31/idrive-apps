'use strict';

// The dark label of BMW's iDrive 8 signs: square corners, a thin light line along the top and bottom that fades out at
// the ends, white numbers and thin grey units.
const FILL = [20, 22, 23, 236], EDGE = [112, 123, 128], WHITE = '#ffffff', UNIT = '#a3adb2';
const AROUND = [[-1, -1], [0, -1.3], [1, -1], [-1.3, 0], [1.3, 0], [-1, 1], [0, 1.3], [1, 1]];
const NUMBER = { font: 'bold', literal: true }, WORD = { font: 'light', literal: true };

function labelCard(cv, x, y, w, h) {
    cv.fillRect(x, y, w, h, FILL);
    const steps = 32, line = Math.max(1, h * 0.028), k = cv.k || 1;
    const at = index => Math.round((x + index * w / steps) * k) / k;      // whole pixels: no gaps between the steps
    for (let index = 0; index < steps; index++) {
        const end = Math.min(index + 0.5, steps - index - 0.5) / (steps * 0.3);
        const color = EDGE.concat(Math.round(255 * Math.min(1, end)));
        cv.fillRect(at(index), y, at(index + 1) - at(index), line, color);
        cv.fillRect(at(index), y + h - line, at(index + 1) - at(index), line, color);
    }
}

/** "12 min · 6 km" as numbers and what stands between them. */
function runs(text) {
    return (String(text).match(/\d[\d:.,]*|[^\d]+/g) || []).map(part => ({ part, number: /^\d/.test(part) }));
}

function labelWidth(cv, text, size) {
    return runs(text).reduce((sum, { part, number }) => sum + cv.textWidth(part, size, number ? NUMBER : WORD), 0);
}

/** Centred on x; y is the baseline. shade (optional): a colour drawn just under the text; halo
 * (optional): a colour drawn thinly all round it, for text without a card. */
function labelText(cv, text, x, y, size, options = {}) {
    let pen = x - labelWidth(cv, text, size) / 2;
    for (const { part, number } of runs(text)) {
        const style = number ? NUMBER : WORD;
        if (options.halo) for (const [dx, dy] of AROUND) cv.text(part, pen + dx, y + dy, size, options.halo, style);
        if (options.shade) cv.text(part, pen, y + 0.7, size, options.shade, style);
        cv.text(part, pen, y, size, number ? options.number || WHITE : options.unit || UNIT, style);
        pen += cv.textWidth(part, size, style);
    }
}

module.exports = { labelCard, labelWidth, labelText, FILL, UNIT };
