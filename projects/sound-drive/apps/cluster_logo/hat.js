'use strict';

const { Canvas } = require('./kit/canvas');

// A Christmas hat, drawn in a 120 x 100 grid; its brim rests on y = 88 around x = 50.
const WIDTH = 120, HEIGHT = 100, REST = [50, 86];
const TILT = -0.12;

function curve(points) {
    const out = [];
    for (let i = 0; i + 3 < points.length; i += 3) {
        const [a, b, c, d] = points.slice(i, i + 4);
        for (let step = 0; step < 16; step++) {
            const t = step / 16, u = 1 - t;
            out.push([0, 1].map(k => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k]));
        }
    }
    return out;
}

/** The hat's tail swings round the top of the hat: more towards the pompom, nothing below it, where the fur is. */
function swing([x, y], angle) {
    const along = Math.max(0, Math.min(1, (x - 74) / 24)), down = Math.max(0, Math.min(1, (70 - y) / 12));
    const turn = angle * along * along * (3 - 2 * along) * down, cos = Math.cos(turn), sin = Math.sin(turn);
    return [80 + (x - 80) * cos - (y - 16) * sin, 16 + (x - 80) * sin + (y - 16) * cos];
}

/** The hat with `unit` pixels per grid unit; sway: the tail's angle, radians. */
function drawHat(unit, sway = 0) {
    const canvas = new Canvas(Math.ceil(WIDTH * unit), Math.ceil(HEIGHT * unit));
    const [cx, cy] = REST, cos = Math.cos(TILT), sin = Math.sin(TILT);
    const place = ([x, y]) => [(cx + (x - cx) * cos - (y - cy) * sin) * unit, (cy + (x - cx) * sin + (y - cy) * cos) * unit];
    const at = point => place(sway ? swing(point, sway) : point);
    const fill = (points, color) => canvas.fill(curve(points).map(at), color);
    const ball = (x, y, r, color) => { const [px, py] = at([x, y]); canvas.circle(px, py, r * unit, color); };

    // the cloth: up from the brim, over the top and down to the pompom
    const cloth = [[14, 78], [16, 50], [30, 20], [56, 14], [80, 9], [101, 24], [105, 50], [95, 40], [86, 39], [79, 43], [84, 54], [86, 66], [86, 78], [62, 80], [38, 80], [14, 78]];
    fill(cloth, '#b3141f');
    fill([[18, 76], [21, 50], [34, 25], [57, 19], [66, 17], [72, 20], [70, 26], [52, 34], [44, 54], [44, 78], [36, 78], [27, 78], [18, 76]], '#d42531');
    fill([[24, 72], [27, 50], [38, 31], [54, 25], [42, 36], [34, 52], [33, 73], [30, 73], [27, 73], [24, 72]], '#e8505a');
    // the fold
    fill([[79, 43], [70, 34], [62, 31], [52, 32], [63, 35], [73, 44], [79, 60], [82, 55], [81, 48], [79, 43]], '#7d0c15');
    // the fur: a soft shadow under it, then the light
    const fur = [[12, 81, 10], [25, 84, 10.5], [38, 85, 11], [51, 85, 11], [64, 85, 11], [77, 83, 10.5], [89, 80, 10]];
    fur.forEach(([x, y, r]) => ball(x, y, r, '#b9c2cf'));
    fur.forEach(([x, y, r]) => ball(x, y - 1.8, r * 0.88, '#eef1f5'));
    fur.forEach(([x, y, r]) => ball(x - 1.5, y - 4, r * 0.55, '#ffffff'));
    ball(106, 56, 11, '#b9c2cf');
    ball(105.3, 54.6, 9.6, '#eef1f5');
    ball(103.5, 52, 5.6, '#ffffff');
    return canvas;
}

module.exports = { drawHat, WIDTH, HEIGHT, REST };
