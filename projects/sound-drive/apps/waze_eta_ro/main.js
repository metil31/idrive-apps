'use strict';

const net = require('net');
const mgu = require('./kit/mgu');
const { conditionOf } = require('./kit/car');
const { ScaledCanvas } = require('./kit/canvas');
const { withFade } = require('./kit/fade-render');
const { labelCard, labelWidth, labelText } = require('./kit/oem-label');
const ClusterRender = withFade(require('./cluster_render_client').ClusterRender);
const { PANEL, ORIGIN, hasPanel } = require('./kit/cluster-panel');
const { displayPreview } = require('./kit/display-preview');
const { menuLanguage } = require('./kit/menu-language');
const { driveProfiles } = require('./kit/drive-profile');
const { watchRetry } = require('./kit/watch-retry');
const { drawArrival, roundMetres, NEAR, FRAME_MS } = require('./kit/arrival-flag');
const { metres, bends, targetBend, Bender, drawBend } = require('./kit/bend-arrow');

const SOCKET = '/run/waze-eta-reader/control.sock';
const READER_POLL_MS = 2000;
const TEXTURE_SCALE = 3, GLASS_SCALE = 4;
const ETA_CARD = { margin: 7, top: 9, faceHeight: 34, radius: 0, shadowX: 1, shadowY: -1, spread: 6, shadowAlpha: 62 };
const TURN_CARD = { margin: 12, top: 11, faceHeight: 38, radius: 0, shadowX: 3, shadowY: -2, spread: 9, shadowAlpha: 52 };
const SIZE = [70, 80, 90, 100, 110, 120, 130];
const HUD = { x: 0, y: 0, w: 800, h: 480 };
const PARTS = [
    { row: 'WE', enabled: 'hud', keys: ['x', 'y', 'size'], base: [220, 270], target: 'hud', w: 230, h: 46 },
    { row: 'WE_CL', enabled: 'cluster', keys: ['clusterX', 'clusterY', 'clusterSize'], base: [544, 425], target: 'panel', w: 270, h: 48 },
    { row: 'WE_TH', enabled: 'turnHud', keys: ['turnHudX', 'turnHudY', 'turnHudSize'], base: [415, 185], target: 'hud', w: 118, h: 44, turn: true, style: 'turnHudStyle' },
    { row: 'WE_TC', enabled: 'turnCluster', keys: ['turnClusterX', 'turnClusterY', 'turnClusterSize'], base: [544, 120], target: 'panel', w: 138, h: 56, turn: true },
];
// the HUD arrow that bends as the turn comes closer: its picture, and how it is redrawn
const BEND = { w: 170, h: 128, arrow: 92, scale: 2, stepDegrees: 2, everyMs: 100, nextTurn: 60 };
const STYLES = ['bend', 'icon'];
// the last metres: a flag in the arrival's place, and "Arrived" when the route ends there
const ARRIVAL = { scale: 2, demoMs: 15000, demoFrom: 700, arrivedNear: 150, lostMs: 15000, showMs: 4000 };
const DEMO_RUN = { from: 450, ms: 14000, stay: 2500 };
// what each driving mode keeps of its own (Sport: the settings themselves; Comfort: its own copy)
const PROFILE = { veil: true, keys: [].concat(...PARTS.map(part => [part.enabled].concat(part.keys, part.style || []))), enables: PARTS.map(part => part.enabled),
    cluster: [].concat(...PARTS.filter(part => part.target === 'panel').map(part => [part.enabled].concat(part.keys))) };
const MOVES = { LEFT: [0, -10], RIGHT: [0, 10], UP: [1, -10], DOWN: [1, 10] };
const STATUS = {
    idle: ['Waiting for reader', 'Asteapta cititorul'], hidden: ['Waiting for CarPlay', 'Asteapta ecranul CarPlay'],
    waiting: ['Waiting for the next frame', 'Asteapta urmatorul cadru'],
    'no-eta': ['ETA bar could not be read', 'Bara ETA nu a putut fi citita'],
    confirming: ['Confirming ETA', 'Confirma valoarea ETA'], live: ['ETA read from Waze', 'ETA citit din Waze'],
    'capture-failed': ['Capture unavailable', 'Captura indisponibila'],
    'capture-format': ['Unknown capture format', 'Format de captura necunoscut'],
    'no-screen-event': ['Waiting for CarPlay navigation', 'Asteapta un traseu CarPlay'],
    unavailable: ['Reader unavailable', 'Cititor indisponibil'],
};
const DETAILS = {
    'capture-timeout': ['Capture timed out', 'Timp expirat la captura'],
    'missing-capture-tool': ['Capture tool missing', 'Utilitarul de captura lipseste'],
    'no-frame': ['No frame captured', 'Captura nu a produs un cadru'],
    'unreadable-frame': ['Frame unreadable', 'Cadrul nu a putut fi citit'],
    'access-denied': ['Access denied', 'Acces refuzat'],
    'capture-start-failed': ['Capture could not start', 'Captura nu a putut porni'],
    'reader-off': ['Reader is not running', 'Cititorul nu este pornit'],
};
const DEMO_ETA = { arrival: '16:28', duration: '12 min', distance: '6 km', demo: true };
const DEMO_TURNS = [
    { kind: 'right', distance: '530 m', demo: true },
    { kind: 'left', distance: '70 m', demo: true },
    { kind: 'roundabout', exit: 2, distance: '100 m', demo: true },
    { kind: 'lanes', distance: '700 m', demo: true, lanes: [
        { kind: 'straight', active: true }, { kind: 'straight', active: true }, { kind: 'right', active: false },
    ] },
    { kind: 'fork-left', distance: '250 m', demo: true },
    { kind: 'fork-right', distance: '250 m', demo: true },
];

function request(command) {
    return new Promise((resolve, reject) => {
        let result = '';
        const socket = net.createConnection(SOCKET, () => socket.write(command + '\n'));
        socket.setTimeout(1500, () => socket.destroy(new Error('Request timed out')));
        socket.on('error', reject);
        socket.on('close', () => reject(new Error('Reader disconnected')));
        socket.on('data', (part) => {
            result += part.toString('utf8');
            if (result.length > 1024) socket.destroy(new Error('Response too large'));
        });
        socket.on('end', () => {
            try { resolve(JSON.parse(result)); } catch (error) { reject(error); }
        });
    });
}

function stepOf(settings, part) {
    const step = settings.get(part.keys[2]);
    return Number.isInteger(step) && SIZE[step] ? step : 3;
}

const isBending = (settings, part) => !!part.style && settings.get(part.style) !== 'icon';

/** The size of a part's picture: bending says whether it is the arrow on the road or the plain card. */
const boxOf = (part, bending) => bending ? BEND : part;

function bounds(settings, part, axis) {
    if (part.row === 'WE') return axis === 0 ? [150, 650] : [40, 440];
    const box = boxOf(part, isBending(settings, part)), size = axis === 0 ? box.w : box.h;
    const margin = Math.ceil(size * SIZE[stepOf(settings, part)] / 200);
    if (part.target === 'hud') {
        const extent = axis === 0 ? HUD.w : HUD.h;
        return [margin, extent - margin];
    }
    // the cluster: the whole 1920 × 720 panel, in the coordinates kept from the central area (0, 0 at its corner)
    const origin = axis === 0 ? ORIGIN.x : ORIGIN.y, extent = axis === 0 ? PANEL.w : PANEL.h;
    return [margin - origin, extent - origin - margin];
}

function position(settings, part, axis) {
    const value = settings.get(part.keys[axis]), [min, max] = bounds(settings, part, axis);
    return Number.isInteger(value) ? Math.max(min, Math.min(max, value)) : part.base[axis];
}

function placement(settings, part, bending) {
    const cluster = part.target === 'panel';
    const area = cluster ? PANEL : HUD;
    const cx = position(settings, part, 0) + (cluster ? ORIGIN.x : 0);
    const cy = position(settings, part, 1) + (cluster ? ORIGIN.y : 0);
    const scale = SIZE[stepOf(settings, part)] / 100;
    const box = boxOf(part, bending), w = Math.round(box.w * scale), h = Math.round(box.h * scale);
    if (h < 16) return null;
    return { x: Math.max(area.x, Math.min(area.x + area.w - w, Math.round(cx - w / 2))),
        y: Math.max(area.y, Math.min(area.y + area.h - h, Math.round(cy - h / 2))), w, h };
}

/** An arrival within the last metres as { metres }, or null. */
function nearing(eta) {
    const left = metres(eta.distance);
    return left !== null && left <= NEAR ? { metres: left } : null;
}

function etaLabel(eta) { return eta.arrival + '  ·  ' + eta.duration + '  ·  ' + eta.distance; }

function drawFork(cv, x, y, left) {
    const dir = left ? -1 : 1;
    cv.polyline([[x, y + 3], [x - 8 * dir, y - 5], [x - 8 * dir, y - 13]], 3, '#838a93');
    cv.polyline([[x, y + 13], [x, y + 3], [x + 9 * dir, y - 10]], 4, '#ffffff');
    cv.polyline([[x + 2 * dir, y - 9], [x + 10 * dir, y - 11], [x + 11 * dir, y - 3]], 3, '#ffffff');
}

function drawLanes(cv, lanes, cx, y, width) {
    const step = Math.min(16, width / lanes.length);
    const first = cx - step * (lanes.length - 1) / 2;
    lanes.forEach((lane, index) => {
        const x = first + step * index, stem = lane.active ? '#ffffff' : '#838a93';
        const split = lane.kind.startsWith('straight-');
        if (lane.kind === 'straight' || split) {
            cv.polyline([[x, y + 9], [x, y - 3], [x - 2.5, y]], 1.6, stem);
            cv.polyline([[x, y - 3], [x + 2.5, y]], 1.6, stem);
        }
        if (lane.kind !== 'straight') {
            const dir = lane.kind.endsWith('left') ? -1 : 1;
            const color = (split ? lane.branch : lane.active) ? '#ffffff' : '#838a93';
            const end = x + dir * Math.min(4, step * 0.34);
            cv.polyline([[x, y + 9], [x, y + 5], [end, y + 1]], 1.6, color);
            cv.polyline([[end - dir * 3, y + 1], [end, y + 1], [end, y + 4]], 1.6, color);
        }
    });
}

// the arrival on the HUD stands on the windshield without a card: black shows as nothing there, so the thin halo only
// keeps the lines of a HUD map off the numbers
const BARE = { halo: [0, 0, 0, 150], unit: [206, 215, 221, 255] };

function drawOverlay(part, value) {
    const { w, h } = part;
    const cv = new ScaledCanvas(w, h, TEXTURE_SCALE);
    cv.clear();
    const lanes = value.lanes;
    const text = part.turn ? (value.demo ? 'Demo ' : '') + value.distance : (value.demo ? 'Demo  ' : '') + etaLabel(value);
    const cluster = part.target === 'panel';
    const padding = cluster ? 14 : 9, margin = cluster ? TURN_CARD.margin : 1;
    const iconWidth = 28, leading = part.turn && value.kind !== 'lanes' ? iconWidth + (cluster ? 5 : 8) : 0;
    const maxTextWidth = w - 2 * (padding + margin) - leading;
    const baseSize = 18;
    const size = Math.min(baseSize, baseSize * maxTextWidth / Math.max(1, labelWidth(cv, text, baseSize)));
    const bodyWidth = Math.min(maxTextWidth, Math.max(lanes ? lanes.length * 10 : 0, Math.ceil(labelWidth(cv, text, size))));
    const cardWidth = 2 * padding + leading + bodyWidth;
    // Keep the layer and its anchor stable as the numbers change.
    const left = (w - cardWidth) / 2, y = cluster ? TURN_CARD.top + TURN_CARD.faceHeight / 2 : h / 2;
    const iconCenter = left + padding + iconWidth / 2;
    const textCenter = left + padding + leading + bodyWidth / 2;
    if (cluster) drawClusterCard(cv, left, cardWidth, h, TURN_CARD);
    else if (part.turn) labelCard(cv, left, 1, cardWidth, h - 2);
    if (part.turn && value.kind.startsWith('fork-')) {
        drawFork(cv, iconCenter, y, value.kind === 'fork-left');
    } else if (part.turn && value.kind === 'roundabout') {
        const x = iconCenter;
        cv.arc(x, y, 10, 13, 0, 360, '#7a8188');
        cv.arc(x, y, 9, 13, 20, 284, '#ffffff');
        cv.polyline([[x - 10, y + 6], [x - 10, y + 15]], 4, '#ffffff');
        cv.text(String(value.exit), x, y + 5, 15, '#ffffff', { align: 'center', font: 'bold', literal: true });
    } else if (part.turn && value.kind !== 'lanes') {
        const scale = cluster ? 0.85 : 1;
        const point = (x, dy) => [
            iconCenter + (value.kind === 'right' ? x - 12 : 12 - x) * scale,
            y + (dy - (cluster ? 12 : 13)) * scale,
        ];
        cv.polyline([point(0, 24), point(0, 15), point(3, 9), point(9, 5), point(23, 5)], 4, '#ffffff');
        cv.polyline([point(17, 0), point(23, 5), point(17, 10)], 4, '#ffffff');
    }
    labelText(cv, text, textCenter, lanes ? y - 2 : y + size * 0.34, size, cluster || part.turn ? {} : BARE);
    if (lanes) drawLanes(cv, lanes, textCenter, y + 6, bodyWidth);
    const pixels = cv.canvas.d;
    return Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength);
}

/** The arrow lying on the road; under it a label with the distance and, when Waze shows them, the lanes. */
function drawBendCard(value, bend, distance) {
    const { w, h, arrow, scale } = BEND, cv = new ScaledCanvas(w, h, scale);
    cv.clear();
    drawBend(cv, value.kind, bend, distance, w, arrow);
    const size = 20, height = 32, top = h - height - 1;
    const text = Math.ceil(labelWidth(cv, value.distance, size)), gap = 12;
    const lanes = value.lanes ? Math.min(16 * value.lanes.length, w - text - 3 * gap) : 0;
    const width = Math.min(w, text + 2 * gap + (lanes ? lanes + gap : 0)), left = (w - width) / 2;
    labelCard(cv, left, top, width, height);
    labelText(cv, value.distance, left + gap + text / 2, top + height / 2 + size * 0.34, size);
    if (lanes) drawLanes(cv, value.lanes, left + 2 * gap + text + lanes / 2, top + height / 2, lanes);
    const pixels = cv.canvas.d;
    return Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength);
}

function drawFlagCard(part, flag, ms) {
    const cv = new ScaledCanvas(part.w, part.h, ARRIVAL.scale).clear();
    drawArrival(cv, flag.metres, flag.arrived, ms, part.w, part.h, part.target !== 'hud');
    const pixels = cv.canvas.d;
    return Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength);
}

/** The demo drives up to the turn, stays a moment and starts again. */
function demoDistance(ms) {
    const at = ms % (DEMO_RUN.ms + DEMO_RUN.stay);
    return Math.max(0, Math.round(DEMO_RUN.from * (1 - at / DEMO_RUN.ms) / 10) * 10);
}

const isClusterEta = part => part.target === 'panel' && !part.turn;

function roundedDistance(dx, dy) {
    return dx > 0 && dy > 0 ? Math.sqrt(dx * dx + dy * dy) : Math.max(dx, dy);
}

function drawClusterCard(cv, x, width, height, card) {
    const { top, faceHeight, radius, shadowX, shadowY, spread, shadowAlpha } = card;
    const canvas = cv.canvas, scale = canvas.h / height;
    const first = Math.floor((x + shadowX - spread) * scale);
    const last = Math.ceil((x + width + shadowX + spread) * scale);
    for (let row = (top + shadowY - spread) * scale;
        row < (top + faceHeight + shadowY + spread) * scale; row++) {
        const y = (row + 0.5) / scale - top - faceHeight / 2;
        const dy = Math.abs(y) - faceHeight / 2 + radius;
        const sy = Math.abs(y - shadowY) - faceHeight / 2 + radius;
        for (let col = first; col < last; col++) {
            const vertexX = (col + 0.5) / scale - x - width / 2;
            const dx = Math.abs(vertexX) - width / 2 + radius;
            const faceDistance = roundedDistance(dx, dy) - radius;
            if (faceDistance < 0) continue;
            const sx = Math.abs(vertexX - shadowX) - width / 2 + radius;
            const shadowDistance = roundedDistance(sx, sy) - radius;
            const t = Math.max(0, Math.min(1, 1 - shadowDistance / spread));
            const edge = Math.min(1, faceDistance * scale);
            canvas.d[(row * canvas.w + col) * 4 + 3] = Math.round(shadowAlpha * edge * t * t * (3 - 2 * t));
        }
    }
    labelCard(cv, x, top, width, faceHeight);
}

function glassFrame(part, value, previous) {
    const text = (value.demo ? 'Demo  ' : '') + etaLabel(value);
    const padding = 13, margin = ETA_CARD.margin, font = 18, height = part.h;
    const measure = new ScaledCanvas(1, 1, GLASS_SCALE);
    const natural = labelWidth(measure, text, font), room = part.w - 2 * (padding + margin);
    const size = Math.min(font, font * room / Math.max(1, natural));
    const card = Math.min(part.w - 2 * margin, Math.ceil(labelWidth(measure, text, size)) + 2 * padding);
    const width = Math.max(card + 2 * margin, previous || 0);
    const cv = new ScaledCanvas(width, height, GLASS_SCALE).clear();
    drawClusterCard(cv, (width - card) / 2, card, height, ETA_CARD);
    const baseline = ETA_CARD.top + ETA_CARD.faceHeight / 2 + size * 0.39;
    labelText(cv, text, width / 2, baseline, size, { shade: [12, 12, 12, 143] });
    const pixels = cv.canvas.d;
    // A width change repaints the union to erase old edges. Otherwise only
    // the text band changes, so the top and bottom need no upload.
    const unchangedWidth = card + 2 * margin === previous;
    const stride = width * GLASS_SCALE * 4;
    const y0 = unchangedWidth ? 8 * GLASS_SCALE : 0;
    const y1 = (unchangedWidth ? height - 8 : height) * GLASS_SCALE;
    return {
        area: { x: (part.w - width) * GLASS_SCALE / 2, y: y0, w: width * GLASS_SCALE, h: y1 - y0 },
        pixels: Buffer.from(pixels.buffer, pixels.byteOffset + y0 * stride, (y1 - y0) * stride),
        width: card + 2 * margin,
    };
}

function background(ctx) {
    const { app, signals, log } = ctx;
    const settings = driveProfiles(ctx, PROFILE).live;
    let data = { code: 'idle' }, pending = false, ready = false, stopped = false, leased = false;
    let client, connected = false;
    const bender = new Bender();
    let bent = null, moving = null, demo = null, demoAt = 0, lastNear = null, arrivedAt = null;
    const layers = new Map();
    const preview = displayPreview(signals, log, () => ready && !stopped, draw);
    const want = () => ready && PARTS.some(part => settings.get(part.enabled));
    const drop = (part) => {
        const layer = layers.get(part);
        if (layer) { client.drop(layer.ref); layers.delete(part); }
    };
    function close() {
        const old = client;
        client = null; connected = false;
        layers.clear();
        bent = null;
        move(false);
        if (old) old.close();
    }
    // the pictures between two readings of the distance: only while the arrow is still on its way to its angle
    function move(on) {
        if (on && moving === null) moving = setInterval(draw, BEND.everyMs);
        if (!on && moving !== null) { clearInterval(moving); moving = null; }
    }
    function drawBending(layer, value, sample, now) {
        if (sample !== demo) { demo = sample; demoAt = now; bent = null; }
        const shown = sample ? Object.assign({}, value, { distance: demoDistance(now - demoAt) + ' m' }) : value;
        const distance = metres(shown.distance);
        // another turn: its arrow starts at its own angle, it does not swing back from the last one
        if (!bent || bent.kind !== value.kind || distance !== null && bent.distance !== null && distance > bent.distance + BEND.nextTurn) bender.reset();
        bent = { kind: value.kind, distance };
        const target = targetBend(distance, value.kind), bend = bender.step(target, now);
        const step = Math.round(bend / BEND.stepDegrees);
        const key = ['bend', value.kind, shown.distance, step, JSON.stringify(value.lanes)].join(':');
        if (layer.key !== key && client.pixels(layer.ref, null, drawBendCard(shown, step * BEND.stepDegrees, distance))) layer.key = key;
        return !!sample || bend !== target;
    }
    /** What the flag shows, or null: not close enough yet. The demo drives there and stops. */
    function flagOf(value, sample, now) {
        const word = settings.get('menuLanguage') === 'ro' ? 'Sosit' : 'Arrived';
        if (value.arrived) return { arrived: word };
        if (!sample) return nearing(value);
        if (sample !== demo) { demo = sample; demoAt = now; }
        const left = ARRIVAL.demoFrom * (1 - ((now - demoAt) % ARRIVAL.demoMs) / (ARRIVAL.demoMs - 3000));
        return left > NEAR ? null : { metres: Math.max(0, left), arrived: left <= 0 ? word : '' };
    }
    function draw() {
        const now = Date.now();
        const fresh = (value, ttl) => value && now >= value.at && now - value.at < ttl ? value : null;
        const eta = fresh(data.eta, 120000), turn = fresh(data.turn, 9500);
        const sample = preview.current();
        const near = eta && nearing(eta);
        if (near) { lastNear = { metres: near.metres, at: now }; arrivedAt = null; }
        else if (eta) lastNear = null;
        else if (lastNear) {
            // the route ended close to its destination
            if (!data.eta && lastNear.metres <= ARRIVAL.arrivedNear && now - lastNear.at < ARRIVAL.lostMs) arrivedAt = now;
            lastNear = null;
        }
        const arrived = arrivedAt !== null && now - arrivedAt < ARRIVAL.showMs ? { arrived: true } : null;
        const values = new Map();
        if (!stopped && ready) for (const part of PARTS) {
            const value = sample && sample.part === part ? sample.value : settings.get(part.enabled) && (part.turn ? turn : eta || arrived);
            if (value) values.set(part, value);
        }
        if (!values.size) { close(); return; }
        if (!client) {
            const active = client = new ClusterRender('waze_eta_ro');
            active.on('ready', () => { if (client === active) { connected = true; draw(); } });
            active.on('disconnected', () => { if (client === active) connected = false; });
            active.connect();
        }
        if (!connected) return;
        if (client.veil) client.veil(!sample && settings.veiled());
        let busy = false;
        for (const part of PARTS) {
            const { target } = part;
            const wanted = values.has(part) && (target !== 'panel' || hasPanel(client));
            const bending = wanted && isBending(settings, part) && bends(values.get(part).kind);
            if (wanted && part.style && !bending) bent = null;
            const rect = wanted && placement(settings, part, bending);
            let layer = layers.get(part);
            const flag = rect && !part.turn ? flagOf(values.get(part), sample && sample.part === part ? sample : null, now) : null;
            const mode = bending ? 'bend' : flag ? 'flag' : 'card';
            if (!rect || layer && layer.mode !== mode) { drop(part); layer = null; }
            if (!rect) continue;
            const shape = JSON.stringify(rect);
            if (!layer) {
                const scale = bending ? BEND.scale : flag ? ARRIVAL.scale : isClusterEta(part) ? GLASS_SCALE : TEXTURE_SCALE, box = boxOf(part, bending);
                // on the HUD the top class, over a theme's own HUD; on the cluster the overlays, as before
                const ref = client.image(Object.assign({ target, klass: target === 'hud' ? 'alert' : 'overlay', z: (target === 'hud' ? 900 : 0) + (part.turn ? 13 : 12),
                    iw: box.w * scale, ih: box.h * scale, sampling: 'bilinear', fps: bending || flag ? 10 : 2, contend: 0, yield: 1 }, rect));
                if (!ref) continue;
                layers.set(part, layer = { ref, target, shape, mode });
            } else if (shape !== layer.shape) { client.set(layer.ref, rect); layer.shape = shape; }
            const value = values.get(part);
            if (bending) {
                if (drawBending(layer, value, sample && sample.part === part ? sample : null, now)) busy = true;
                continue;
            }
            if (flag) {
                busy = true;
                const wave = Math.floor(now / FRAME_MS), name = [flag.arrived || roundMetres(flag.metres), wave].join(':');
                if (layer.key !== name && client.pixels(layer.ref, null, drawFlagCard(part, flag, wave * FRAME_MS))) layer.key = name;
                continue;
            }
            const key = (value.demo ? 'demo:' : '') + (part.turn ? [value.kind, value.exit, value.distance, JSON.stringify(value.lanes)].join(':') : etaLabel(value));
            if (layer.key === key) continue;
            if (isClusterEta(part)) {
                const frame = glassFrame(part, value, layer.width);
                if (client.pixels(layer.ref, [frame.area], frame.pixels)) {
                    layer.width = frame.width;
                    layer.key = key;
                }
            } else if (client.pixels(layer.ref, null, drawOverlay(part, value))) layer.key = key;
        }
        move(busy || !!sample && !sample.part.turn);
    }
    async function refresh() {
        if (stopped || pending || !want() && !leased) return;
        pending = true;
        const reading = want();
        try {
            const maneuvers = PARTS.some(part => part.turn && settings.get(part.enabled));
            data = await request(reading ? (maneuvers ? 'start' : 'eta') : 'stop');
            leased = reading;
        } catch (error) {
            data = Object.assign({}, data, { code: 'unavailable', captureDetail: error.code === 'EACCES' ? 'access-denied' :
                error.code === 'ENOENT' ? 'reader-off' : '' });
        } finally { pending = false; }
        if (stopped) { if (leased) request('stop').catch(() => {}); return; }
        draw();
        if (reading !== want()) refresh();
    }
    let timer = null;
    function pollWhileEnabled() {
        if (want() && timer === null) timer = setInterval(tick, READER_POLL_MS);
        if (!want() && timer !== null) { clearInterval(timer); timer = null; }
    }
    function tick() { pollWhileEnabled(); draw(); refresh(); }
    const condition = watchRetry(signals, 'de.bmw.infrastructure.VehicleCondition', '1', {
        VehicleCondition: (v) => { ready = conditionOf(v && v.statusConditionVehicle) === 10; if (!ready) preview.stop(); tick(); },
    }, log, { pollMs: 10000, poll: () => PARTS.some(part => settings.get(part.enabled)) });
    settings.onChange(tick);
    app.on('shutdown', () => {
        stopped = true;
        clearInterval(timer); preview.stop(); close();
        if (!pending && leased) request('stop').catch(() => {});
        condition.stop();
    });
    return { refresh, preview, snapshot: () => ({ data, ready, clusterVisible: PARTS.some(part => part.target === 'panel' && layers.has(part)) }) };
}

function start(ctx) {
    const { app, ui, background } = ctx;
    const profiles = driveProfiles(ctx, PROFILE), settings = profiles.menu;
    const language = menuLanguage(ctx), { t } = language;
    const driveRows = profiles.wire({ ui, t });
    const samples = PARTS.map(part => (part.turn ? DEMO_TURNS : [DEMO_ETA]).map(value => ({ part, value })));
    const selected = () => background && background.preview.selected();
    const adjustable = part => settings.get(part.enabled) || selected() && selected().part === part;
    const shown = new Map();
    const set = (key, value) => { if (settings.get(key) !== value) settings.set(key, value); };
    function show(method, id, value) {
        const key = method + id;
        if (shown.get(key) === value) return;
        shown.set(key, value); ui[method](id, value);
    }
    const sections = PARTS.map(part => ({ part, slider: ui.comp(part.row + '_SIZE') }));
    ui.onClick('WE_TH_STYLE', ({ row }) => { if (STYLES[row]) set('turnHudStyle', STYLES[row]); });
    for (const [index, { part, slider }] of sections.entries()) {
        const { row, enabled, keys, base } = part;
        for (const [sampleIndex, sample] of samples[index].entries()) {
            ui.onClick(row + '_DEMO' + sampleIndex, () => {
                if (!background || !background.snapshot().ready) return;
                background.preview.toggle(sample);
                render();
            });
        }
        ui.onClick(row + '_ON', () => set(enabled, !settings.get(enabled)));
        for (const [direction, [axis, delta]] of Object.entries(MOVES)) {
            ui.onClick(row + '_' + direction, () => {
                const [min, max] = bounds(settings, part, axis), next = position(settings, part, axis) + delta;
                if (adjustable(part) && next >= min && next <= max) set(keys[axis], next);
            });
        }
        ui.onClick(row + '_RESET', () => { if (adjustable(part)) { set(keys[0], base[0]); set(keys[1], base[1]); } });
        if (slider && slider.on) slider.on('changed', step => { if (adjustable(part) && SIZE[step]) set(keys[2], step); });
    }
    function render() {
        if (!ui.isVisible('MAIN')) return;
        const state = background ? background.snapshot() : { data: {}, ready: false };
        const fresh = language.render();
        if (fresh) shown.clear();
        driveRows.render(fresh);
        const { data } = state;
        const detail = DETAILS[data.captureDetail];
        const diagnostic = detail ? t(...detail) : String(data.captureDetail || '').replace(/^exit:/, t('Code ', 'Cod ')).replace(' bytes', t(' bytes', ' octeti'));
        const any = PARTS.some(part => settings.get(part.enabled));
        const status = !any ? t('Display disabled', 'Afisare dezactivata') : !state.ready ? t('Waiting for READY', 'Asteapta starea READY') :
            t(...(STATUS[data.code] || STATUS.idle)) + (diagnostic ? ' · ' + diagnostic : '');
        show('text', 'WE_STATUS', status);
        show('text', 'WE_ETA', data.eta ? etaLabel(data.eta) : t('Estimated arrival', 'Sosire estimata') + ' · —');
        show('text', 'WE_MAP_STATUS', state.clusterVisible ? t('Waze overlay on cluster', 'Afisaj Waze pe bord') :
            t('Waiting for cluster overlay', 'Asteapta afisajul pe bord'));
        show('text', 'WE_DEMO_STATUS', background && background.preview.current() ?
            t('Demo active', 'Demo activ') : t('Demo requires READY and standstill', 'Demo disponibil in READY cu masina oprita'));
        show('enabled', 'WE_DEMO_STOP', !!selected());
        for (const { part, slider } of sections) {
            const { row } = part, enabled = !!adjustable(part), step = stepOf(settings, part);
            show('checked', row + '_ON', !!settings.get(part.enabled));
            if (part.style) show('selected', row + '_STYLE', isBending(settings, part) ? 0 : 1);
            show('text', row + '_POS', t('Position · ', 'Pozitie · ') + position(settings, part, 0) + ', ' + position(settings, part, 1) + ' px');
            for (const [direction, [axis, delta]] of Object.entries(MOVES)) {
                const [min, max] = bounds(settings, part, axis), next = position(settings, part, axis) + delta;
                show('enabled', row + '_' + direction, enabled && next >= min && next <= max);
            }
            show('enabled', row + '_SIZE', enabled);
            show('enabled', row + '_RESET', enabled);
            if (shown.get(row + ':step') !== step) {
                shown.set(row + ':step', step);
                ui.cells(row + '_SIZE', 0, { TextDescription: t('Size · ', 'Marime · ') + SIZE[step] + '%' });
                if (slider && slider.setStepValue) slider.setStepValue(step);
                else ui.cells(row + '_SIZE', 0, { Value: step });
            }
        }
    }
    function stopDemo() {
        if (background) background.preview.stop();
    }
    ui.onClick('WE_DEMO_STOP', () => { stopDemo(); render(); });
    let timer;
    function visible(open) {
        clearInterval(timer);
        if (open) { shown.clear(); render(); timer = setInterval(render, 1000); }
        else stopDemo();
    }
    ui.onVisible((name, open) => { if (name === 'MAIN') visible(open); });
    settings.onChange(render);
    app.on('shutdown', () => visible(false));
    visible(ui.isVisible('MAIN'));
}

mgu.run({ background, start });
