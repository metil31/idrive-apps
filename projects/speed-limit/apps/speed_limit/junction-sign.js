'use strict';

const { inflateSync } = require('zlib');
const { Canvas, ScaledCanvas } = require('./kit/canvas');
const art = require('./junction-art');
const { TEXTURE_SCALE, label: drawLabel, WHITE, UNIT } = require('./sign');

const sprites = {};

function junctionFrame(item, size, onLeft) {
    // the distance in the dark label the other signs use, from behind the sign's edge
    const number = (item.demo ? 'DEMO ' : '') + item.metres, font = Math.max(10, Math.round(size * (item.demo ? 0.2 : 0.28)));
    const bold = { literal: true, font: 'bold' }, light = { literal: true, font: 'light' }, measure = new Canvas(1, 1);
    const wide = Math.ceil(measure.textWidth(item.demo ? 'DEMO 99' : '99', font, bold)), unit = Math.ceil(measure.textWidth('m', font * 1.15, light));
    const pad = Math.round(size * 0.1), extra = pad + wide + unit + pad;
    const cx = (onLeft ? extra : 0) + size / 2;
    const canvas = new ScaledCanvas(size + extra, size, TEXTURE_SCALE);
    const height = Math.round(size * 0.5), top = Math.round((size - height) / 2), under = Math.round(size * 0.5);
    drawLabel(canvas, onLeft ? 0 : size - under, top, extra + under, height, !onLeft);
    const split = onLeft ? pad + wide : size + pad + wide, base = size / 2 + font * 0.36;
    canvas.text(number, split, base, font, WHITE, Object.assign({ align: 'right' }, bold));
    canvas.text('m', split + 1, base, font * 1.15, UNIT, light);
    const icon = Math.round(size * 0.84);
    if (!sprites[item.kind]) sprites[item.kind] = inflateSync(Buffer.from(art[item.kind], 'base64'));
    canvas.drawImage(sprites[item.kind], 96, 96, Math.round(cx - icon / 2), Math.round((size - icon) / 2), icon, icon);

    const pixels = canvas.canvas.d;
    return { w: canvas.w, offset: onLeft ? extra : 0, px: Buffer.from(pixels.buffer, pixels.byteOffset, pixels.length) };
}

module.exports = { junctionFrame };
