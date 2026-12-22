'use strict';

const { Canvas, ramp } = require('./kit/canvas');

// Each path is an original outline in an 82-unit cap-height grid.
// Additional contours cut the open counters out of digits and letters.
const GLYPHS = {
    M: [128, '0,82 48,0 81,0 81,31 99,0 128,0 128,82 98,82 98,53 81,82 53,82 53,52 35,82'],
    H: [120, '0,4 4,0 31,0 34,3 34,28 37,31 83,31 86,28 86,3 89,0 116,0 120,4 120,78 116,82 89,82 86,79 86,55 83,52 37,52 34,55 34,79 31,82 4,82 0,78'],
    T: [120, '0,4 4,0 116,0 120,4 120,20 116,24 78,24 75,27 75,78 71,82 45,82 41,78 41,27 38,24 4,24 0,20'],
    X: [155, '29,0 70,0 88,19 115,0 155,0 108,38 136,82 95,82 78,55 44,82 0,82 57,38'],
    Z: [115, '7,0 115,0 115,19 47,61 114,61 114,82 0,82 0,62 68,21 7,21'],
    L: [100, '0,0 34,0 34,60 100,60 100,82 0,82'],
    i: [34, '0,0 34,0 34,19 0,19', '0,29 34,29 34,82 0,82'],
    'ș': [98, '13,14 94,14 94,30 28,30 28,40 82,40 98,47 98,73 85,82 0,82 0,65 70,65 70,55 15,55 0,48 0,23', '53,87 74,87 61,99 47,99'],
    u: [99, '0,15 29,15 29,60 34,65 70,65 70,15 99,15 99,82 70,82 70,77 61,82 18,82 0,74'],
    e: [98, '0,20 7,15 30,12 68,12 91,15 98,20 98,54 28,54 28,65 98,65 98,82 29,82 7,78 0,73', '27,28 72,28 72,40 27,40'],
    d: [103, '70,0 103,0 103,82 29,82 8,78 0,71 0,29 8,22 30,19 70,19', '32,38 70,38 70,63 32,63'],
    0: [126, '9,2 118,2 126,9 126,73 118,80 9,80 0,74 0,9', '30,22 96,22 96,60 30,60'],
    1: [63, '0,11 24,0 63,0 63,82 26,82 26,25 0,25'],
    2: [124, '0,2 115,2 124,8 124,38 118,45 31,45 31,58 124,58 124,80 0,80 0,37 7,30 93,30 93,22 0,22'],
    3: [125, '0,4 30,2 62,1 94,2 125,4 125,36 120,40 125,45 125,79 95,81 62,82 29,81 0,79 0,60 40,61 85,61 87,59 87,49 40,49 40,33 87,33 87,19 49,20 0,22'],
    4: [124, '50,1 90,1 44,43 92,43 92,26 124,26 124,81 92,81 92,64 0,64 0,43'],
    5: [125, '0,2 122,2 122,22 31,22 31,34 116,34 125,41 125,73 117,80 0,80 0,59 93,59 93,51 0,51'],
    6: [134, '7,2 131,2 131,22 34,22 34,34 124,34 134,41 134,73 125,80 0,80 0,9', '34,51 102,51 102,62 34,62'],
    7: [124, '0,2 124,2 124,24 66,81 25,81 83,24 0,24'],
    8: [135, '7,2 128,2 135,9 135,73 128,80 7,80 0,74 0,9', '31,19 104,19 104,31 31,31', '31,50 104,50 104,63 31,63'],
    9: [114, '17,0 94,0 114,9 114,69 99,82 4,82 4,62 72,62 80,57 80,49 17,49 0,40 0,9', '34,17 80,17 80,32 34,32'],
};
const STRIPES = [
    [0, 32, ['#559cce', '#78bafb', '#4399e8', '#277cbe', '#22659f']],
    [32, 33, ['#344f83', '#5a76ad', '#324f94', '#263c77', '#203460']],
    [65, 33, ['#c72f40', '#f4737d', '#de3549', '#ba2339', '#9d1c30']],
];
const SILVER = ['#afb0b2', '#c5c6c8', '#e7e8ea', '#ececed', '#c4c5c8', '#a8aaae', '#b6b7ba', '#a5a7aa'];
// How much of the light silver each tone keeps.
const TONES = { light: 1, medium: 0.84, dark: 0.68, shadowline: 0.33, carbon: 'carbon' };
const HEIGHT = 88;
const MAX_SCALE = 4;
const MAX_TEXTURE_WIDTH = 1920;
const MAX_TEXTURE_HEIGHT = 720;
const TITLE = { font: 'bold', literal: true };
const measure = new Canvas(1, 1);
const MHT_LABEL = 'MHT Smecheroasa';
const MHT_SCALE = 3;
const MHT_INSET = 44;
const MHT_PLATE_TOP = HEIGHT * MHT_SCALE + 8;
const MHT_PLATE_HEIGHT = 116;

function plan(label) {
    const misu = label === 'Mișu';
    const mht = label === MHT_LABEL;
    const match = mht ? [null, 'MHT', null] : misu ? [null, label, null] : /^((?:(?:i?X[1-7]?|i[3457]|Z[34]) )?X?M[0-9]*[ideL]*)(?: (.+))?$/.exec(label);
    if (!match) throw new Error('Unknown emblem ' + label);
    const [, main, suffix] = match;
    const shapes = [];
    let x = mht ? 3 + MHT_INSET / MHT_SCALE : 3, hatX = 0;
    for (const char of main) {
        if (char === ' ') { x += 14; continue; }
        if (char === 'M') {
            for (const [offset, width, colors] of STRIPES) {
                shapes.push({ x: x + offset, colors,
                    paths: ['0,82 48,0 ' + (48 + width) + ',0 ' + width + ',82'] });
            }
            x += 98;
            if (!hatX) hatX = x + 84;           // over the top of the first M
        }
        const [width, ...paths] = GLYPHS[char];
        shapes.push({ x, paths, colors: SILVER });
        x += width + (mht ? 12 : char === 'X' && main.startsWith('X3') ? 19 : 13);
    }
    if (mht) {
        const iw = Math.round((x - 9) * MHT_SCALE) + 56 - MHT_INSET;
        const ih = MHT_PLATE_TOP + MHT_PLATE_HEIGHT + 13;
        return { width: iw / MHT_SCALE, height: ih / MHT_SCALE, iw, ih, scale: MHT_SCALE, shapes, mht, hatX };
    }
    const suffixX = x + 6;
    const width = Math.ceil(suffix ? suffixX + measure.textWidth(suffix.toUpperCase(), 35, TITLE) + 6 : x - 10);
    const height = misu ? HEIGHT + 17 : HEIGHT;
    const scale = Math.min(MAX_SCALE, MAX_TEXTURE_WIDTH / width, MAX_TEXTURE_HEIGHT / height);
    return { width, height, iw: Math.min(MAX_TEXTURE_WIDTH, Math.ceil(width * scale)), ih: Math.ceil(height * scale),
        scale, shapes, suffix, suffixX, hatX };
}

/**
 * Carbon fibre, a 2 x 2 twill under clear lacquer: each tow runs over two and under two, a step further on every row,
 * which makes the diagonal. The upright tows catch the light, the lying ones stay dark. Grey for a point of the badge.
 */
const TOW = 7.4, FIBRE = 0.9;
function carbon(x, y) {
    const column = Math.floor(x / TOW), row = Math.floor(y / TOW), u = x / TOW - column, v = y / TOW - row;
    const step = ((column + row) % 4 + 4) % 4, upright = step < 2;
    // across: the round of the tow; along: a float two tows long, high in the middle and dipping under at its ends
    const across = upright ? u : v, along = (upright ? v + (step === 1 ? 1 : 0) : u + (step === 3 ? 1 : 0)) / 2;
    const round = Math.sqrt(Math.max(0, 1 - Math.pow(2 * across - 1, 2) * 0.92)), rise = Math.sin(Math.PI * (0.08 + 0.84 * along));
    const fibre = 1 + 0.1 * Math.sin((upright ? x : y) * 2 * Math.PI / FIBRE);
    const weave = (upright ? 24 + 74 * rise : 10 + 24 * rise) * (0.35 + 0.65 * round) * fibre;
    const lacquer = 50 * Math.exp(-Math.pow((y - 20) / 13, 2)) + 16 * Math.exp(-Math.pow((y - 66) / 9, 2));
    return Math.min(255, 7 + weave + lacquer);
}

function paintShape(pixels, width, shape, scale, tone) {
    const woven = shape.colors === SILVER && tone === 'carbon', keep = shape.colors === SILVER && !woven ? tone : 1;
    const paths = shape.paths.map(path => path.split(' ').map(pair => pair.split(',').map(Number)));
    const bottom = Math.max(...paths.map(points => Math.max(...points.map(point => point[1]))));
    for (let row = 0; row < Math.floor(bottom * scale); row++) {
        const py = (row + 0.5) / scale;
        const edges = [];
        for (const points of paths) {
            for (let index = 0; index < points.length; index++) {
                const [x1, y1] = points[index], [x2, y2] = points[(index + 1) % points.length];
                if ((y1 > py) !== (y2 > py)) edges.push((shape.x + x1 + (py - y1) * (x2 - x1) / (y2 - y1)) * scale);
            }
        }
        edges.sort((a, b) => a - b);
        const color = ramp(shape.colors, py / 82);
        const brush = shape.colors === SILVER ? Math.cos(py * 1.42) * 0.2 : 0;
        // Shade the inside edges of the silver face using badge-space height.
        const topFade = Math.max(0, Math.min(1, (20 - py) / 16));
        const bottomFade = Math.max(0, Math.min(1, (23 - Math.abs(82 - py)) / 18));
        const topShade = 58 * topFade ** 2 * (3 - 2 * topFade);
        const bottomShade = 65 * bottomFade ** 2 * (3 - 2 * bottomFade);
        const faceShade = shape.colors === SILVER ? topShade + bottomShade : 0;
        const reflectionDistance = Math.min(1, Math.abs(py - 35) / 17);
        const reflection = shape.colors === SILVER ? 13 * (1 + Math.cos(Math.PI * reflectionDistance)) : 0;
        for (let index = 0; index < edges.length; index += 2) {
            const left = edges[index], right = edges[index + 1];
            for (let column = Math.floor(left); column < Math.ceil(right); column++) {
                const coverage = Math.min(column + 1, right) - Math.max(column, left);
                const dest = ((row + Math.round(3 * scale)) * width + column) * 4;
                const edge = shape.colors === SILVER && py < 39 ? Math.max(0, 1 - (column + 0.5 - left) / (1.8 * scale)) * 3 : 0;
                const existing = pixels[dest + 3] / 255;
                const alpha = Math.min(1, existing + coverage);
                const grey = woven ? carbon((column + 0.5) / scale, py) : 0;
                for (let channel = 0; channel < 3; channel++) {
                    pixels[dest + channel] = Math.round((pixels[dest + channel] * existing + (woven ? grey : Math.min(255, color[channel] + brush + edge - faceShade + reflection)) * keep * coverage) / (existing + coverage));
                }
                pixels[dest + 3] = Math.round(255 * alpha);
            }
        }
    }
}

function drawMhtPlate(canvas) {
    // All coordinates here refer to the approved 3× artwork.
    for (let row = 0; row < MHT_PLATE_HEIGHT; row++) {
        const y = MHT_PLATE_TOP + row;
        const t = row / MHT_PLATE_HEIGHT;
        const offset = (1 - t) * 54;
        const left = Math.ceil(MHT_INSET + offset);
        const right = Math.floor(canvas.w - 24 + offset * 0.42);
        const edge = t < 0.55 ? '#3f3f3f' : '#1e1e1e';
        canvas.fillRect(left, y, right - left + 1, 1, edge);
        if (row >= 5 && row < MHT_PLATE_HEIGHT - 5) {
            const shade = Math.round(25 - 17 * t);
            canvas.fillRect(left + 5, y, right - left - 9, 1, [shade, shade, shade, 255]);
        }
    }
    for (let row = 0; row < 53; row++) {
        const x = Math.round(93 + (53 - row) * 0.34);
        const color = row < 7 ? '#e6e1de' : row <= 25 ? '#ccc7c1' : '#a9a39f';
        canvas.fillRect(x, MHT_PLATE_TOP + 30 + row, 158, 1, color);
    }

    const label = 'Smecheroasa', fontSize = 94;
    const mask = new Canvas(Math.ceil(measure.textWidth(label, fontSize, TITLE)) + 18, 110);
    mask.text(label, 5, 85, fontSize, '#ffffff', TITLE);
    const left = 282, width = canvas.w - left - 65, height = 87;
    for (let row = 0; row < height; row++) {
        const sourceRow = Math.floor(row * mask.h / height) * mask.w;
        const x = left + Math.round((height - row) * 0.27);
        const y = MHT_PLATE_TOP + 10 + row;
        const tone = 241 - 30 * row / height;
        for (let col = 0; col < width; col++) {
            const source = sourceRow + Math.floor(col * mask.w / width);
            const alpha = mask.d[source * 4 + 3];
            if (alpha) canvas._blend(x + col, y, [tone, tone - 6, tone - 9, alpha], 1);
        }
    }
}

function draw(art, toneName = 'light') {
    const tone = TONES[toneName] || 1;
    const canvas = new Canvas(art.iw, art.ih);
    for (const shape of art.shapes) paintShape(canvas.d, canvas.w, shape, art.scale, tone);
    if (art.mht) drawMhtPlate(canvas);
    if (art.suffix) canvas.text(art.suffix.toUpperCase(), art.suffixX * art.scale, 63 * art.scale, 35 * art.scale, [201, 204, 212].map(value => Math.round(value * (tone === 'carbon' ? 0.5 : tone))).concat(255), TITLE);
    return canvas;
}

module.exports = { plan, draw, TONES };
