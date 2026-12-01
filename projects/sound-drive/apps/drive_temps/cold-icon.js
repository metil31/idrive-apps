'use strict';

const { ScaledCanvas } = require('./kit/canvas');

const WIDTH = 64;
const HEIGHT = 38;
const SCALE = 3;

function smoothPath(start, segments) {
    const points = [start];
    for (const [end, control] of segments) {
        if (control) {
            const [x, y] = points[points.length - 1];
            for (let step = 1; step < 6; step++) {
                const t = step / 6, u = 1 - t;
                points.push([
                    u * u * x + 2 * u * t * control[0] + t * t * end[0],
                    u * u * y + 2 * u * t * control[1] + t * t * end[1],
                ]);
            }
        }
        points.push(end);
    }
    return points;
}

function renderColdIcon() {
    const icon = new ScaledCanvas(WIDTH, HEIGHT, SCALE);
    const blue = '#68caff', glass = '#a0e2ff', shadow = '#122d49';
    // Long bonnet and a compact rear overhang, with wheel arches cut into the sill.
    const profile = smoothPath([9.5, 28.5], [
        [[5.2, 27.1], [6.2, 28.4]], [[5, 23.1], [4.6, 25.9]],
        [[10.5, 19.7], [5.8, 20.6]], [[21, 17.9]],
        [[29.6, 11.6], [25.5, 13.3]], [[36.1, 10.1], [32.6, 10.4]],
        [[47.6, 10.6], [42.8, 9.9]], [[53, 13.5], [51.4, 10.9]],
        [[57.7, 18.6]], [[59.3, 23.2], [59.3, 20.1]],
        [[58.7, 27.5], [59.9, 26.4]], [[55, 28.5], [57.7, 28.2]],
        [[49.2, 22.7], [54.6, 22.7]], [[43.4, 28.5], [43.8, 22.7]],
        [[21.1, 28.5]], [[15.3, 22.7], [20.7, 22.7]], [[9.5, 28.5], [9.9, 22.7]],
    ]);
    icon.fill(profile, '#102945');
    icon.stroke(profile, 3.6, shadow);
    icon.stroke(profile, 1.65, blue);

    for (const x of [15.3, 49.2]) {
        icon.circle(x, 28.5, 4.3, shadow);
        icon.arc(x, 28.5, 2.45, 3.8, 0, 360, blue);
    }

    const windows = smoothPath([24.7, 18], [
        [[33.7, 13.1], [29.3, 13.7]], [[47.3, 13.1], [40.3, 12.6]],
        [[51.3, 16], [49.7, 13.3]], [[48.6, 18.1]],
    ]);
    icon.stroke(windows, 1.2, blue);
    icon.stroke([[6.7, 22.4], [11.4, 21.3]], 1.35, glass);
    icon.stroke([[54.1, 20.1], [57.6, 20.8]], 1.35, glass);

    // Knock out the roof line around the temperature mark.
    icon.stroke([[37, 4.6], [37, 15.9]], 5.2, shadow);
    icon.circle(37, 16.3, 3.9, shadow);
    icon.stroke([[37, 4.6], [37, 15.9]], 2.15, glass);
    icon.circle(37, 16.3, 2.45, glass);
    icon.stroke([[38.6, 7.3], [40.9, 7.3]], 1.2, glass);
    return icon.canvas;
}

module.exports = { WIDTH, HEIGHT, SCALE, renderColdIcon };
