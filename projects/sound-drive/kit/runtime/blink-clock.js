'use strict';

/**
 * blink-clock.js - keeps an app's turn signals in step with the car's own lamps.
 *
 * The car tells when a lamp comes on: Light's Indicators, CDS2's statusIndicate or, on cars with neither, the turn
 * signal's own message sent again at each flash (StatusFunctionsIndicators2, with an echo about 80 ms later). The clock
 * measures the time between flashes and runs on by itself, so a late message does not shake the picture. Which signals
 * carry the beat was found by Redline (cauliflowermossgrape/apps, MIT) and vr-hud-turn; none of their code is used.
 *
 *   const clock = new BlinkClock();
 *   clock.start(ms)            a turn signal, or another side: the first flash begins
 *   clock.flash(source, ms)    a lamp came on; source: 'lamp', 'cds' or 'repeat'
 *   clock.phase(ms)            where the blink is: 0 (a flash begins) to CYCLE_MS
 */
const { field, number, CYCLE_MS } = require('./indicators');

const RANK = { repeat: 1, cds: 2, lamp: 3 };
const SHORTEST = 500, LONGEST = 1100;       // a turn signal blinks 60 to 120 times a minute
const KEEP = 8, ENOUGH = 3;
const LIT = { BLINKER_LINKS_EIN: true, BLINKER_RECHTS_EIN: true, BEIDE_BLINKER_EIN: true };

class BlinkClock {
    constructor() {
        this.period = CYCLE_MS;
        this.gaps = [];
        this.start(0);
    }

    start(ms) {
        this.anchor = ms;               // where a flash began
        this.source = null;
        this.last = null;               // the last flash the car told of
    }

    flash(source, ms) {
        if (RANK[source] < (RANK[this.source] || 0)) return;
        if (source !== this.source) { this.source = source; this.last = null; }
        const since = ms - (this.last === null ? this.anchor : this.last);
        if (this.last === null && since >= 0 && since < this.period / 2) {
            // the first one: the lamp itself is right, a repeated message there is only an echo
            if (source !== 'repeat') this.anchor = ms;
            this.last = this.anchor;
            return;
        }
        if (since >= 0 && since < this.period / 2) return;
        const cycles = Math.round(since / this.period), gap = since / cycles;
        if (since > 0 && cycles <= 4 && gap >= SHORTEST && gap <= LONGEST) {
            this.gaps.push(gap);
            if (this.gaps.length > KEEP) this.gaps.shift();
            if (this.gaps.length >= ENOUGH) this.period = this.gaps.slice().sort((a, b) => a - b)[this.gaps.length >> 1];
        }
        // messages come late, never early: follow an early one more than a late one; far off starts afresh
        const expected = this.anchor + Math.round((ms - this.anchor) / this.period) * this.period, off = ms - expected;
        this.anchor = Math.abs(off) > this.period / 4 ? ms : expected + off * (off < 0 ? 0.8 : 0.35);
        this.last = ms;
    }

    phase(ms) {
        const at = (ms - this.anchor) % this.period;
        return (at < 0 ? at + this.period : at) * CYCLE_MS / this.period;
    }
}

/** Tells when a lamp comes on, from the values of one source: true at that moment. */
function lampEdges() {
    let lit = false;
    return on => {
        const edge = on === true && !lit;
        if (on !== null) lit = on;
        return edge;
    };
}

/** Is a lamp lit? From Light's Indicators or CDS2's statusIndicate; null when the value does not say. */
function lampLit(value) {
    const raw = field(value, 'statusIndicateDirection'), n = number(raw);
    if (n !== null) return n <= 3 ? n > 0 : null;
    return typeof raw === 'string' ? LIT[raw] === true : null;
}

/** Is this the very message that came last? Then it marks a flash. */
function repeats() {
    let last = null;
    return value => {
        const key = JSON.stringify([field(value, 'controlIndicateDirection'), field(value, 'activeFunctionIndicateDirection')]), same = key === last;
        last = key;
        return same;
    };
}

/** The watches for the beat, added to what the app hears of the direction: heard(value, ms) returns the direction. */
function beatWatches(clock, heard, now) {
    const again = repeats(), lamp = lampEdges(), cds = lampEdges();
    return [
        ['de.bmw.body.Light', '1', {
            StatusFunctionsIndicators: value => { heard(value, now()); },
            StatusFunctionsIndicators2: value => {
                const at = now(), same = again(value), direction = heard(value, at);
                if (same && direction && direction !== 'off') clock.flash('repeat', at);
            },
            Indicators: value => { if (lamp(lampLit(value))) clock.flash('lamp', now()); },
        }],
        ['de.bmw.infotainment.vehicle.CDS2', '1', { statusIndicate: value => { if (cds(lampLit(value))) clock.flash('cds', now()); } }],
    ];
}

module.exports = { BlinkClock, lampLit, lampEdges, repeats, beatWatches };
