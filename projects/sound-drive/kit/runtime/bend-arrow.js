'use strict';

/**
 * bend-arrow.js - the next turn as an arrow lying on the road ahead: straight while the junction is far, bending more
 * as it comes closer, and at the turn's own angle when it is there. The idea is HUD Turn's (Zakh294/bmw-sugar-apps,
 * MIT); the drawing is our own.
 *
 *   metres('1.2 km')            -> 1200, null when it is no distance
 *   targetBend(metres, kind)    -> degrees, right +
 *   new Bender().step(target, now)   eases the drawn angle towards the target
 *   drawBend(cv, kind, bend, metres, w, h)   draws into the box 0, 0, w, h
 */
const ANGLE = { left: -90, right: 90, 'fork-left': -32, 'fork-right': 32 };
const CURVE = [[400, 0], [200, 0.25], [100, 0.5], [30, 1]];     // metres, how much of the turn's angle
const UNKNOWN = 0.35, RATE = 40, REACH = 400;                   // degrees a second; the farthest distance drawn apart
const RAD = Math.PI / 180;
const CAMERA = { height: 5.4, pitch: 47 * RAD };
const WIDTH = 1.05, HEAD = 2.6, HEAD_LENGTH = 1.7, RADIUS = 1.3, LEG = 2.5, START = 0.2;
const FACE = '#ffffff', SIDE = [96, 150, 190, 255], OTHER = [122, 131, 140, 200];

function metres(text) {
    const match = /^\s*(\d+(?:[.,]\d+)?)\s*(km|m)\s*$/i.exec(String(text));
    if (!match) return null;
    return Math.round(Number(match[1].replace(',', '.')) * (match[2].toLowerCase() === 'km' ? 1000 : 1));
}

const bends = kind => Object.prototype.hasOwnProperty.call(ANGLE, kind);

function targetBend(distance, kind) {
    const full = ANGLE[kind] || 0;
    if (distance === null) return full * UNKNOWN;
    if (distance >= CURVE[0][0]) return 0;
    for (let index = 1; index < CURVE.length; index++) {
        const [far, before] = CURVE[index - 1], [near, after] = CURVE[index];
        if (distance >= near) return full * (before + (after - before) * (far - distance) / (far - near));
    }
    return full;
}

class Bender {
    constructor() { this.value = null; this.at = 0; }
    reset() { this.value = null; }
    step(target, now) {
        const reach = RATE * Math.max(0, Math.min(1000, now - this.at)) / 1000;
        this.at = now;
        if (this.value === null || Math.abs(target - this.value) <= reach) this.value = target;
        else this.value += Math.sign(target - this.value) * reach;
        return this.value;
    }
}

/** The way as [x, z] points on the road: up to the junction, round the bend, and out of it. */
function way(bend, junction, leg) {
    const points = [];
    for (let z = START; z < junction; z += 0.25) points.push([0, z]);
    points.push([0, junction]);
    let x = 0, z = junction, heading = 0;
    const go = (length, turn) => {
        const middle = (heading + turn / 2) * RAD;
        x += Math.sin(middle) * length; z += Math.cos(middle) * length; heading += turn;
        points.push([x, z]);
    };
    const parts = Math.max(1, Math.ceil(Math.abs(bend) / 6));
    if (bend) for (let index = 0; index < parts; index++) go(RADIUS * Math.abs(bend) * RAD / parts, bend / parts);
    for (let left = leg; left > 0.01; left -= 0.25) go(Math.min(0.25, left), 0);
    return points;
}

/** The arrow's edge round the way: the band, then a head (none when head is 0). */
function outline(points, width, head, headLength) {
    let cut = points.length - 1;
    const tip = points[cut];
    if (head) while (cut > 1 && Math.hypot(tip[0] - points[cut][0], tip[1] - points[cut][1]) < headLength) cut--;
    const side = (index, half) => {
        const a = points[Math.max(0, index - 1)], b = points[Math.min(points.length - 1, index + 1)];
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        return [points[index][0] + (b[1] - a[1]) / length * half, points[index][1] - (b[0] - a[0]) / length * half];
    };
    const left = [], right = [];
    for (let index = 0; index <= cut; index++) { left.push(side(index, -width / 2)); right.push(side(index, width / 2)); }
    if (head) left.push(side(cut, -head / 2), tip, side(cut, head / 2));
    return left.concat(right.reverse());
}

function drawBend(cv, kind, bend, distance, w, h) {
    const near = distance === null ? 0.5 : Math.sqrt(Math.min(REACH, distance) / REACH);
    const junction = 2.4 + 1.7 * near;
    const focal = w * 0.79, sin = Math.sin(CAMERA.pitch), cos = Math.cos(CAMERA.pitch);
    const project = ([x, z]) => {
        const depth = z * cos + CAMERA.height * sin;
        return [w / 2 + focal * x / depth, h * 0.38 + focal * (CAMERA.height * cos - z * sin) / depth];
    };
    const shape = (points, width, head) => outline(points, width, head, HEAD_LENGTH).map(project);
    if (kind.startsWith('fork-')) cv.fill(shape(way(-bend * 0.6, junction, LEG * 0.8), WIDTH * 0.7, 0), OTHER);
    const arrow = shape(way(bend, junction, LEG), WIDTH, HEAD);
    cv.fill(arrow.map(([x, y]) => [x, y + h * 0.035]), SIDE);
    cv.fill(arrow, FACE);
    // the near end of the arrow comes out of nothing, and nothing is left under the box
    const { canvas } = cv, k = cv.k, from = Math.round(h * 0.76 * k), to = Math.round(h * k);
    for (let row = from; row < canvas.h; row++) {
        const keep = Math.max(0, 1 - (row - from) / (to - from));
        for (let at = row * canvas.w * 4 + 3, end = at + canvas.w * 4; at < end; at += 4) canvas.d[at] *= keep;
    }
}

module.exports = { metres, bends, targetBend, Bender, drawBend };
