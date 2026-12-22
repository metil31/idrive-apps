'use strict';

// Turns what the navigation services send into short log lines that show how it is laid out, without places: road and
// destination names become their length, and positions are left out.
const PIECE = 270, PER_FIELD = 40, TOTAL = 260, GAP_MS = 2500;
const PLACE = /lat|lon|position|coord|altitude|geo/i;
const PLAIN = /^(?:[\d\s.,:]*|(?:IC|CID|HUD|RSE)[.\w]*|[A-Z][A-Z0-9_]{1,40}|km|m|mi|ft|yd)$/;

function redact(value, key = '', depth = 0) {
    if (value === null || value === undefined) return null;
    if (PLACE.test(key)) return '#';
    if (typeof value === 'string') return PLAIN.test(value) ? value : 'T' + value.length;
    if (typeof value === 'number') return Number.isInteger(value) ? value : Math.round(value * 1000) / 1000;
    if (typeof value === 'boolean') return value;
    if (typeof value !== 'object') return String(value).slice(0, 24);
    if (Buffer.isBuffer(value) || value.buffer instanceof ArrayBuffer) return 'B' + value.length;
    if (depth > 9) return '...';
    if (Array.isArray(value)) {
        const out = value.slice(0, 5).map(item => redact(item, key, depth + 1));
        if (value.length > 5) out.push('+' + (value.length - 5));
        return out;
    }
    const out = {};
    Object.keys(value).forEach(name => { out[name] = redact(value[name], name, depth + 1); });
    return out;
}

/** The first distance in a manoeuvre list: a string of digits, or a number under a key that names a distance. */
function distanceIn(value, key = '', depth = 0) {
    if (depth > 10 || value === null || value === undefined) return null;
    if (/distance/i.test(key) && (typeof value === 'number' && value > 0 || typeof value === 'string' && /\d/.test(value))) return String(value).trim();
    if (typeof value !== 'object') return null;
    for (const name of Object.keys(value)) {
        const found = distanceIn(value[name], Array.isArray(value) ? key : name, depth + 1);
        if (found) return found;
    }
    return null;
}

class Recorder {
    constructor(log, now = Date.now) {
        this.log = log;
        this.now = now;
        this.fields = new Map();
        this.lines = 0;
    }

    line(text) {
        for (let at = 0, part = 0; at < text.length; at += PIECE, part++) {
            if (this.lines >= TOTAL) return;
            this.lines++;
            this.log.info((part ? '> ' : '') + text.slice(at, at + PIECE));
        }
    }

    value(name, value) {
        const field = this.fields.get(name) || { count: 0, logged: 0, at: -Infinity, last: '', distance: null };
        this.fields.set(name, field);
        field.count++;
        field.distance = distanceIn(value) || field.distance;
        const text = JSON.stringify(redact(value)), at = this.now();
        if (text === field.last || field.logged >= PER_FIELD || at - field.at < GAP_MS) return;
        Object.assign(field, { last: text, at, logged: field.logged + 1 });
        this.line(name + ' = ' + text);
    }
}

module.exports = { Recorder, redact, distanceIn };
