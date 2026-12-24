'use strict';

const { indicator, unwrap, field, number, restOf } = require('./kit/indicators');
const { BlinkClock } = require('./kit/blink-clock');
const { NEAR, FRAME_MS } = require('./kit/arrival-flag');

const MOVE_MS = 40;
// from a message of the car to the picture on the windscreen, filmed in the car (24 Dec 2026): the arrows are drawn this much ahead
const LEAD_MS = 130;
const INDICATOR_MS = 8000;
const LEAVE_MS = 360;           // the last arrow sliding off when the signal is cancelled
const ETA_MS = 30000;
const LIMIT = 7 * 86400;
const METRES = { KM: 1000, METER: 1, MILE_US: 1609.344, MILE_UK: 1609.344, FEET: 0.3048, YARD: 0.9144,
    1: 1000, 2: 1609.344, 3: 1609.344, 4: 1, 5: 0.9144, 6: 0.3048 };

function fresh(now, at, maxAge) {
    const age = now - at;
    return age >= 0 && age < maxAge;
}
function bool(v) {
    v = unwrap(v);
    if (v === true || v === 1 || v === 'true' || v === '1') return true;
    if (v === false || v === 0 || v === 'false' || v === '0') return false;
    return null;
}
// Read-only CarPlay DestinationInfo fields, as documented by Aref's MIT ETA Bar.
function waypointList(v) {
    v = unwrap(v);
    return Array.isArray(v) ? v : field(v, 'waypoints');
}

function decodeWaypoints(v) {
    const route = waypointList(v);
    if (!Array.isArray(route) || route.length === 0) return null;
    const destinations = route.map(unwrap);
    const final = destinations.filter((p) => p && bool(p.isCheckeredFlag) === true);
    const d = final.length ? final[final.length - 1] : destinations[destinations.length - 1];
    if (!d || typeof d !== 'object') return null;
    const stamp = unwrap(d.estimatedArrivalTime) || {}, t = unwrap(stamp.time) || {};
    const h = number(t.hour === undefined ? t.hours : t.hour), m = number(t.minute === undefined ? t.minutes : t.minute);
    const f = unwrap(d.formattedDistance) || {}, raw = number(f.rawDistance), formatted = number(f.distance);
    const unit = f.unit && typeof f.unit === 'object' ? (f.unit.name || f.unit.value) : f.unit;
    const metres = raw !== null ? raw : formatted !== null && METRES[unit] ? formatted * METRES[unit] : null;
    const travel = number(d.travelTime);
    const seconds = travel !== null && travel > 0 && travel < LIMIT ? travel : null;
    const pad = (n) => String(n).padStart(2, '0');
    const date = unwrap(stamp.date) || {};
    const arrival = bool(t.invalid) !== true && bool(date.invalid) !== true && Number.isInteger(h) && h < 24 &&
        Number.isInteger(m) && m < 60 ? pad(h) + ':' + pad(m) : null;
    if ((metres === 0 && !seconds) || travel === 0 && metres === null) return null;
    return arrival || seconds || metres > 0 ? { arrival, seconds, metres } : null;
}

function routeLabel(route, ro = false) {
    const parts = [];
    if (route.arrival) parts.push((ro ? 'Sosire ' : 'Arrival ') + route.arrival);
    if (route.seconds !== null) {
        const minutes = Math.ceil(route.seconds / 60);
        parts.push(minutes < 60 ? minutes + ' min' :
            Math.floor(minutes / 60) + ' h ' + (minutes % 60) + ' min');
    }
    if (route.metres > 0) {
        parts.push(route.metres < 1000 ? Math.round(route.metres) + ' m' :
            (route.metres / 1000).toFixed(route.metres < 10000 ? 1 : 0).replace('.', ro ? ',' : '.') + ' km');
    }
    return parts.join(' · ');
}

class HudState {
    constructor() {
        this.awake = false;
        this.active = null;
        this.metadata = null;
        this.provider = null;
        this.waypointCount = null;
        this.hasEtaValues = false;
        this.route = null;
        this.routeAt = null;
        this.signal = 'off';
        this.signalAt = 0;
        this.beat = new BlinkClock();
        this.left = null;       // { direction, at }: a turn signal that has just gone off
    }

    setReady(ready) {
        if (this.awake && !ready) {
            this.route = null;
            this.routeAt = null;
            this.waypointCount = null;
            this.hasEtaValues = false;
            this.signal = 'off';
        }
        this.awake = ready;
    }

    setFlag(key, v) {
        const value = bool(field(v, key));
        if (value === null) return;
        if (key === 'projectedGuidanceActive') {
            this.active = value;
            if (!value) this.route = null;
        } else if (key === 'projectedGuidanceMetadataAvailable') {
            if (this.metadata === true && !value) this.route = null;
            this.metadata = value;
        }
        if (!this.carplayRoute()) this.route = null;
    }

    setProvider(v) {
        const provider = field(v, 'guidingProvider');
        const value = provider && typeof provider === 'object' ? (provider.name || unwrap(provider)) : provider;
        if (typeof value !== 'string' && typeof value !== 'number') return;
        const isCarPlay = value === 'CAR_PLAY' || value === '1' || value === 1;
        if (this.provider === true && !isCarPlay) this.route = null;
        this.provider = isCarPlay;
        if (!this.carplayRoute()) this.route = null;
    }

    setWaypoints(v, now) {
        const route = waypointList(v);
        this.waypointCount = Array.isArray(route) ? route.length : null;
        const estimate = decodeWaypoints(route);
        this.hasEtaValues = !!estimate;
        this.route = this.carplayRoute() ? estimate : null;
        this.routeAt = now;
    }

    carplayRoute() {
        if (this.active === false) return false;
        if (this.provider === true) return true;
        return this.metadata === true && (this.active === true || this.provider === null);
    }

    etaStatus(now, t = en => en) {
        if (this.active === false) return t('CarPlay guidance inactive', 'Ghidajul CarPlay este inactiv');
        if (this.routeAt === null) return t('Waiting for CarPlay route data', 'Asteapta date de traseu CarPlay');
        if (this.waypointCount === 0) return t('CarPlay sent an empty destination list', 'CarPlay a trimis o lista de destinatii goala');
        if (this.waypointCount === null) return t('Unknown CarPlay route format', 'Format de traseu CarPlay nerecunoscut');
        if (!this.hasEtaValues) return t('CarPlay sent no ETA values', 'CarPlay nu a trimis valori pentru ETA');
        if (!this.carplayRoute()) return t('CarPlay route source unconfirmed', 'Sursa traseului CarPlay nu este confirmata');
        if (!this.route) return t('Waiting for a new route estimate', 'Asteapta o estimare noua pentru traseul activ');
        if (!fresh(now, this.routeAt, ETA_MS)) return t('Route data expired', 'Datele de traseu nu mai sunt actuale');
        return '';
    }

    etaDiagnostics(t = en => en) {
        const status = (v) => v === null ? '—' : v ? t('yes', 'da') : t('no', 'nu');
        return t('Guidance active ', 'Ghidaj activ ') + status(this.active) + t('  ·  Metadata ', '  ·  Metadate ') + status(this.metadata) +
            t('  ·  CarPlay provider ', '  ·  Furnizor CarPlay ') + status(this.provider) + t('  ·  Destinations ', '  ·  Destinatii ') +
            (this.waypointCount === null ? '—' : this.waypointCount);
    }

    setIndicator(v, now) {
        const next = indicator(v);
        if (!next) return null;
        if (next !== this.signal || !fresh(now, this.signalAt, INDICATOR_MS)) this.beat.start(now);
        if (next !== 'off') this.left = null;
        else if (this.signal === 'left' || this.signal === 'right') this.left = fresh(now, this.signalAt, INDICATOR_MS) ? { direction: this.signal, at: now } : null;
        this.signal = next;
        this.signalAt = now;
        return next;
    }

    view(now, settings) {
        const direction = this.awake && settings.get('indicators') && fresh(now, this.signalAt, INDICATOR_MS)
            ? this.signal : 'off';
        const shift = Number(settings.get('indicatorShift')) || 0;       // the arrows later or earlier than the lamps
        const phase = this.beat.phase(now + LEAD_MS - shift), route = this.route;
        const shown = this.awake && settings.get('eta') && this.carplayRoute() && route && fresh(now, this.routeAt, ETA_MS);
        const gone = this.left && this.awake && settings.get('indicators') ? (now - this.left.at) / LEAVE_MS : 1;
        return { direction, phase, leaving: gone >= 0 && gone < 1 ? { direction: this.left.direction, part: gone } : null,
            eta: shown ? routeLabel(route, settings.get('menuLanguage') === 'ro') : '',
            arrival: shown && route.metres !== null && route.metres > 0 && route.metres <= NEAR ? route.metres : null };
    }

    /** When the picture has to change next: often while something moves in it. */
    nextUpdate(now, view) {
        const signal = view.leaving ? MOVE_MS : view.direction === 'off' ? Infinity :
            Math.min(this.signalAt + INDICATOR_MS - now, moment(view));
        return Math.min(signal, view.eta ? this.routeAt + ETA_MS - now : Infinity, view.arrival !== null ? FRAME_MS : Infinity);
    }
}

/** How long the turn signals stay as they are. */
function moment({ direction, phase }) {
    return direction === 'both' ? MOVE_MS : Math.max(MOVE_MS, restOf(phase));
}

module.exports = { HudState, decodeWaypoints, routeLabel, field, indicator, moment, LEAD_MS, INDICATOR_MS, ETA_MS };
