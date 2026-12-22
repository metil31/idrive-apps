'use strict';

const fs = require('fs');
const net = require('net');
const { execFile } = require('child_process');
const { model, readEta, readTurn, readSpeedLimit, hasWazeDock } = require('./ocr');
const INTERVAL = 4000;
const MAX_BACKOFF = 24000;
const CAPTURE_TIMEOUT = 4500;
const KEEP = 120000;
const TURN_KEEP = 9500;
const LEASE = 12000;
const LIMIT_KEEP = 10500;     // two captures and one that could not be read
const START_WINDOW = 45000;
const FRAME = '/run/waze-eta-reader/frame.rgb';
const SOCKET = '/run/waze-eta-reader/control.sock';
const SIZES = [[1920, 720], [1280, 480], [1440, 540], [960, 360]];

function metres(distance) {
    const match = /^(\d+(?:[.,]\d+)?) (km|m|mi)$/.exec(distance);
    return match ? Number(match[1].replace(',', '.')) * { m: 1, km: 1000, mi: 1609.344 }[match[2]] : NaN;
}

function sameTrip(previous, current) {
    // The distance can change between good frames, particularly near arrival.
    return previous.layout === current.layout && previous.arrival === current.arrival &&
        previous.duration === current.duration &&
        (previous.distance === current.distance || Math.abs(metres(previous.distance) - metres(current.distance)) <= 300);
}

function state(now) {
    const ends = { navigation: 0, limit: 0 };
    let front = null, bootstrap = 0, generation = 0, guidance = false, maneuvers = false;
    let last = null, candidate = null, code = 'idle';
    let lastTurn = null, candidateTurn = null, missedTurn = false;
    let candidateLanes = '';
    const clearTurn = () => { lastTurn = candidateTurn = null; missedTurn = false; candidateLanes = ''; };
    let lastLimit = null, candidateLimit = null;
    let limitCode = 'waiting';
    const clearLimit = () => { lastLimit = candidateLimit = null; limitCode = 'waiting'; };
    const leased = (channel) => now() < ends[channel];
    const active = () => leased('navigation') || leased('limit');
    const canCapture = () => front === true || (front === null && (guidance || now() < bootstrap));
    return {
        start(channel = 'navigation', turns = true) {
            if (!active()) {
                bootstrap = now() + START_WINDOW;
                generation++; last = null; candidate = null; code = 'waiting';
                clearTurn(); clearLimit();
            }
            if (channel === 'limit' && !leased('limit')) clearLimit();
            if (channel === 'navigation') {
                if (maneuvers && !turns) clearTurn();
                maneuvers = turns;
            }
            ends[channel] = now() + LEASE;
        },
        stop() {
            ends.navigation = 0;
            last = candidate = null;
            clearTurn();
            if (!active()) { generation++; code = 'idle'; clearLimit(); }
        },
        setFront(value) {
            if (value === front) return false;
            front = value; generation++; candidate = null; code = value ? 'waiting' : 'hidden';
            clearTurn(); clearLimit();
            return true;
        },
        setGuidance(value) { guidance = value === true || value === 1; },
        captureToken() { return active() && canCapture() ? generation : null; },
        wantsLimit: () => leased('limit'),
        wantsManeuvers: () => leased('navigation') && maneuvers,
        result(token, value, reason, turn, limit, capturedAt = now(), limitReason = '') {
            if (!active() || !canCapture() || token !== generation) return;
            if (!leased('limit')) clearLimit();
            // one frame without a readable sign (a banner over it, a redraw) keeps the last one until it is too old
            else if (!limit) limitCode = limitReason || (value ? 'no-sign' : reason || 'no-sign');
            else {
                const previous = candidateLimit;
                limitCode = 'confirming';
                // A late or conflicting frame cannot refresh a previous road sign.
                lastLimit = previous && previous.kmh === limit && capturedAt > previous.at && capturedAt - previous.at < LIMIT_KEEP ?
                    { kmh: limit, at: capturedAt, since: previous.at } : null;
                candidateLimit = { kmh: limit, at: capturedAt };
                if (lastLimit) limitCode = 'live';
            }
            if (!leased('navigation')) return;
            if (!maneuvers || !value || !turn) {
                if (missedTurn) clearTurn();
                else {
                    missedTurn = true; candidateTurn = null; candidateLanes = '';
                    if (lastTurn && lastTurn.kind === 'lanes') lastTurn = null;
                    else if (lastTurn) delete lastTurn.lanes;
                }
            } else {
                const key = turn.kind + ':' + (turn.exit || '');
                const verified = lastTurn && lastTurn.kind === turn.kind && lastTurn.exit === turn.exit &&
                    now() - lastTurn.at < TURN_KEEP;
                const laneKey = turn.lanes ? JSON.stringify(turn.lanes) : '';
                if (candidateTurn === key || verified) {
                    lastTurn = Object.assign({ at: now() }, turn);
                    if (candidateTurn !== key || candidateLanes !== laneKey) delete lastTurn.lanes;
                    if (turn.kind === 'lanes' && !lastTurn.lanes) lastTurn = null;
                } else lastTurn = null;
                missedTurn = false;
                candidateTurn = key;
                candidateLanes = laneKey;
            }
            code = value ? 'confirming' : reason;
            if (!value) { candidate = null; return; }
            const key = [value.arrival, value.duration, value.distance].join('|');
            if (candidate && capturedAt >= candidate.at && capturedAt - candidate.at <= LEASE && sameTrip(candidate.eta, value)) {
                last = { key, arrival: value.arrival, duration: value.duration, distance: value.distance,
                    layout: value.layout, at: now() };
                code = 'live';
            }
            candidate = { eta: value, at: capturedAt };
        },
        snapshot() {
            if (!active()) return { code: 'idle', active: false };
            const age = last ? now() - last.at : Infinity;
            const limitAge = lastLimit ? now() - lastLimit.at : Infinity;
            return { limitCode: canCapture() ? limitCode : 'hidden', code: canCapture() ? code : front === null ? 'no-screen-event' : 'hidden', active: true,
                eta: leased('navigation') && age >= 0 && age < KEEP ? last : null,
                limit: leased('limit') && canCapture() && limitAge >= 0 && limitAge < LIMIT_KEEP ? lastLimit : null,
                turn: leased('navigation') && maneuvers && canCapture() && lastTurn && now() - lastTurn.at < TURN_KEEP ? lastTurn : null };
        },
    };
}

/** The limit on Waze's own sign, with a route or without one. With a route the ETA tells the layout; without one Waze
 * shows no ETA, so both of the sign's places are looked at and only one of them may hold a sign. A trip in miles is
 * left out: its sign is in mph. */
function limitIn(frame, width, height, templates, eta) {
    if (!hasWazeDock(frame, width, height)) return { limit: null, reason: 'no-waze' };
    if (eta && !/ (m|km)$/.test(eta.distance)) return { limit: null, reason: 'no-sign' };
    const found = (eta ? [eta.layout] : ['fullscreen', 'dashboard'])
        .map(layout => readSpeedLimit(frame, width, height, templates, layout)).filter(Boolean);
    return found.length === 1 ? { limit: found[0], reason: '' } : { limit: null, reason: 'no-sign' };
}

function run() {
    const probe = state(Date.now);
    let templates;
    const interfaceInfo = {
        name: 'CarPlayManager', serviceId: 64353, version: { major: 0, minor: 5 },
        instances: { CarPlayManagerInst1: 128 }, methods: {},
        fields: { projectedGuidanceActive: { schema: { t: 'Bool' }, getter: { id: 2 }, event: { id: 32770, groups: [2] } } },
        events: { onScreenChange: { id: 32773, groups: [5],
            schema: { t: 'Enum', e: { PROJECTED: 0, NATIVE: 1 } } } },
        eventGroups: { fields: { '32770': [2] }, events: { '32773': [5] } },
    };
    let gateStatus = 'initializing', gate, gateEpoch = 0, guidanceDue = 0;
    function guidance(value) {
        probe.setGuidance(value && typeof value === 'object' ? value.projectedGuidanceActive : value);
        scheduleCapture();
    }
    function refreshGuidance() {
        if (!gate || !gate.getValue || Date.now() < guidanceDue) return;
        const proxy = gate, epoch = gateEpoch;
        guidanceDue = Date.now() + 12000;
        Promise.resolve().then(() => proxy.getValue('projectedGuidanceActive', 2500))
            .then(value => { if (gate === proxy && gateEpoch === epoch) guidance(value); }).catch(() => {});
    }
    async function connectGate() {
        let proxy;
        const screen = (value) => {
            if (gate !== proxy) return;
            const owner = value && typeof value === 'object' ? value.screenOwner : value;
            if ((owner === 0 || owner === 'PROJECTED') && probe.setFront(true)) {
                captureFailures = 0;
                nextCapture = 0;
            }
            if (owner === 1 || owner === 'NATIVE') probe.setFront(false);
            scheduleCapture();
        };
        try {
            proxy = await require('/usr/lib/someip.node').buildProxy(interfaceInfo, 'CarPlayManagerInst1');
            await proxy.init();
            gate = proxy;
            await proxy.subscribe({ name: 'onScreenChange', onReceive: screen });
            try {
                await proxy.subscribe({ name: 'projectedGuidanceActive',
                    onReceive: value => { if (gate === proxy) guidance(value); } });
            } catch (error) { console.warn('CarPlay guidance event: ' + error.message); }
            if (proxy.subscribeToAvailability) {
                try { await proxy.subscribeToAvailability((available) => {
                    if (gate !== proxy) return;
                    guidanceDue = 0;
                    if (available) refreshGuidance();
                    else { gateEpoch++; probe.setGuidance(false); probe.setFront(null); scheduleCapture(); }
                }); } catch (error) { console.warn('CarPlay availability: ' + error.message); }
            }
            gateStatus = 'ready';
            refreshGuidance();
        } catch (error) {
            gate = null;
            gateStatus = 'unavailable';
            console.warn('CarPlay: ' + error.message);
            if (proxy && proxy.shutdown) Promise.resolve().then(() => proxy.shutdown()).catch(() => {});
            setTimeout(connectGate, 10000);
        }
    }

    let capturing = false, timer = null, nextCapture = 0, captureFailures = 0;
    let captureDetail = '';
    function clearFrame() { try { fs.unlinkSync(FRAME); } catch (error) {} }
    function scheduleCapture() {
        if (probe.captureToken() === null) {
            if (timer !== null) clearTimeout(timer);
            timer = null;
            return;
        }
        if (capturing || timer !== null) return;
        timer = setTimeout(() => { timer = null; capture(); }, Math.max(0, nextCapture - Date.now()));
    }
    function failedCapture(token, detail, code = 'capture-failed') {
        captureDetail = detail;
        captureFailures++;
        // Do not keep a struggling compositor busy by starting another grab immediately.
        const delay = Math.min(MAX_BACKOFF, INTERVAL * Math.pow(2, Math.min(captureFailures, 3)));
        nextCapture = Date.now() + delay;
        probe.result(token, null, code);
    }
    function capture() {
        const token = probe.captureToken(), capturedAt = Date.now();
        if (capturing || token === null) return;
        capturing = true;
        nextCapture = capturedAt + INTERVAL;
        clearFrame();
        execFile('/usr/bin/winston-grabber', ['-s', 'center', '-n', '1', FRAME], { timeout: CAPTURE_TIMEOUT, killSignal: 'SIGKILL' }, (error) => {
            try {
                if (token !== probe.captureToken()) return;
                if (error) {
                    const detail = error.killed ? 'capture-timeout' : error.code === 'ENOENT' ? 'missing-capture-tool' :
                        Number.isInteger(error.code) ? 'exit:' + error.code : 'capture-start-failed';
                    failedCapture(token, detail);
                    return;
                }
                const size = fs.statSync(FRAME).size;
                const base = Math.sqrt(size / 96);
                const dims = SIZES.find(([w, h]) => w * h * 4 === size) ||
                    (Number.isInteger(base) && base >= 100 && base <= 320 ? [base * 8, base * 3] : null);
                captureDetail = dims ? dims.join(' × ') : size + ' bytes';
                if (!dims) { failedCapture(token, captureDetail, 'capture-format'); return; }
                const frame = fs.readFileSync(FRAME);
                if (!templates) templates = model([require('./eta-atlas.json')]);
                const eta = readEta(frame, dims[0], dims[1], templates);
                const sign = probe.wantsLimit() ? limitIn(frame, dims[0], dims[1], templates, eta) : { limit: null, reason: '' };
                const turn = eta && probe.wantsManeuvers() ? readTurn(frame, dims[0], dims[1], templates, eta.layout) : null;
                captureFailures = 0;
                probe.result(token, eta, 'no-eta', turn, sign.limit, capturedAt, sign.reason);
            } catch (err) {
                console.warn('ETA read: ' + err.message);
                failedCapture(token, err.code === 'ENOENT' ? 'no-frame' : 'unreadable-frame');
            } finally { clearFrame(); capturing = false; scheduleCapture(); }
        });
    }
    // Only fixed operations. No file paths or arbitrary commands from clients.
    const server = net.createServer((socket) => {
        let input = '';
        socket.setTimeout(1500, () => socket.destroy());
        socket.on('error', () => socket.destroy());
        socket.on('data', (data) => {
            input += data.toString('utf8');
            if (input.length > 8) { socket.destroy(); return; }
            if (!input.endsWith('\n')) return;
            socket.pause();
            const command = input.slice(0, -1);
            if (command === 'start' || command === 'eta') {
                if (!probe.snapshot().active) captureDetail = '';
                probe.start('navigation', command === 'start');
            }
            else if (command === 'stop') probe.stop();
            else if (command === 'limit') probe.start('limit');
            else if (command !== 'get') { socket.destroy(); return; }
            socket.end(JSON.stringify(Object.assign(probe.snapshot(), { gateStatus, captureDetail })) + '\n');
            if (command === 'start' || command === 'eta' || command === 'limit') refreshGuidance();
            scheduleCapture();
        });
    });
    try { fs.unlinkSync(SOCKET); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    server.maxConnections = 8;
    server.listen(SOCKET, () => {
        const entry = fs.readFileSync('/etc/group', 'utf8').split('\n')
            .find((row) => row.split(':')[0] === 'tm_oap_app');
        if (!entry) throw new Error('OAP application group is missing');
        fs.chownSync(SOCKET, 0, Number(entry.split(':')[2]));
        fs.chmodSync(SOCKET, 0o660);
    });
    connectGate();
}

if (require.main === module) run();
module.exports = { state, limitIn, KEEP, LEASE };
