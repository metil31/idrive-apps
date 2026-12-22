'use strict';

const net = require('net');
const SOCKET = '/run/waze-eta-reader/control.sock';
const MAX_AGE = 10500;       // as the reader keeps a limit: two captures and one it could not read
const POLL_MS = 1500;

function requestLimit(done) {
    const socket = net.createConnection(SOCKET, () => socket.write('limit\n'));
    let body = '';
    socket.setTimeout(1200, () => socket.destroy());
    socket.on('error', () => socket.destroy());
    socket.on('data', chunk => {
        body += chunk.toString('utf8');
        if (body.length > 2048) { body = ''; socket.destroy(); }
    });
    socket.on('close', hadError => {
        if (!hadError && body.endsWith('\n')) {
            try { const data = JSON.parse(body); done(data && data.limit, data && (data.limitCode || data.code)); return; } catch (error) {}
        }
        done(null, 'offline');
    });
}

/** A confirmed reading: seen twice, the last time not before `since` (the map's own limit changed then) and still fresh. */
function eligible(reading, since, now) {
    return reading && Number.isInteger(reading.kmh) && reading.kmh >= 10 && reading.kmh <= 130 && reading.kmh % 5 === 0 &&
        Number.isFinite(reading.at) && Number.isFinite(reading.since) && reading.at >= since &&
        reading.since < reading.at && reading.at - reading.since < MAX_AGE &&
        reading.at <= now && now - reading.at < MAX_AGE ? reading.kmh : null;
}

function chooseWazeLimit(waze, mode, offline) {
    if (!waze || mode !== 'prefer' && offline && offline.corrected) return null;
    const uncertain = !offline || !offline.limit || offline.inferred || offline.uncertain || offline.variable;
    if (mode !== 'prefer' && !(mode === 'uncertain' && uncertain)) return null;
    return uncertain || offline.limit !== waze ? waze : null;
}

class WazeLimit {
    constructor(request = requestLimit) {
        this.request = request;
        this.reset();
    }

    reset() {
        this.epoch = {};
        this.pending = false;
        this.last = null;
        this.code = '';
        this.road = '';
        this.mapped = null;
        this.since = 0;
        this.due = 0;
    }

    /** road: '' while a reading must not be used; mapLimit: the limit the map has tagged here, else null. A new piece of
     * road alone keeps the reading (a town's streets change piece every few seconds, faster than two captures take);
     * a new tagged limit asks for a capture made after it. */
    tick(now, road, mapLimit) {
        this.road = road;
        if (mapLimit) {
            if (this.mapped && this.mapped !== mapLimit) this.since = now;
            this.mapped = mapLimit;
        }
        if (this.pending || now < this.due) return;
        this.pending = true;
        this.due = now + POLL_MS;
        const epoch = this.epoch;
        this.request((reading, code) => {
            if (epoch !== this.epoch) return;
            this.last = reading;
            this.code = code || '';
            this.pending = false;
        });
    }

    value(now) { return this.road ? eligible(this.last, this.since, now) : null; }
}

module.exports = { WazeLimit, chooseWazeLimit };
