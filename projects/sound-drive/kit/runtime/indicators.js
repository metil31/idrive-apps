'use strict';

/**
 * indicators.js - which way the car indicates, from de.bmw.body.Light's StatusFunctionsIndicators.
 *
 *   indicator(value) -> 'left' | 'right' | 'both' | 'off' | null (says nothing)
 *   fill(phase)      -> { part, light }: how far a dynamic turn signal is filled and how bright it is, phase in ms
 *   pulse(phase)     -> the brightness of the hazards, both sides swelling together, brightest while the lamps are on
 */
// drawn over a cycle of this length; blink-clock.js fits it to the car's own
const HALF_MS = 330, CYCLE_MS = 2 * HALF_MS, FILL_MS = 200, OUT_MS = 100;
const LEFT = [7, 9, 18, 20, 22];
const RIGHT = [8, 10, 19, 21, 23];
const MANUAL = {
    BLINKEN_AUS: 0,
    TIPP_BLINKEN_LINKS_EIN: 1, TIPP_BLINKEN_RECHTS_EIN: 2,
    DAUER_BLINKEN_LINKS_EIN: 3, DAUER_BLINKEN_RECHTS_EIN: 4,
    BEIDSEITIGES_BLINKEN_EIN: 8,
};

function unwrap(v) {
    return v && typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, 'value') ? v.value : v;
}
function field(v, key) {
    v = unwrap(v);
    if (!v || typeof v !== 'object') return v;
    return Object.prototype.hasOwnProperty.call(v, key) ? unwrap(v[key]) : undefined;
}
function number(v) {
    v = unwrap(v);
    if (typeof v === 'string' && /^\d+(?:[.,]\d+)?$/.test(v.trim())) v = Number(v.trim().replace(',', '.'));
    return typeof v === 'number' && isFinite(v) && v >= 0 && v < 4294967295 ? v : null;
}

function indicator(v) {
    const raw = field(v, 'controlIndicateDirection');
    const control = typeof raw === 'string' && Object.prototype.hasOwnProperty.call(MANUAL, raw) ? MANUAL[raw] : number(raw);
    const activeRaw = field(v, 'activeFunctionIndicateDirection');
    const numeric = number(activeRaw);
    const active = numeric === null ? activeRaw : numeric;
    if (control === 8 || active === 6 || active === 'WARNBLINKEN_MANUELL') return 'both';
    if (control === 1 || control === 3) return 'left';
    if (control === 2 || control === 4) return 'right';
    if (LEFT.indexOf(active) >= 0 || /^(DAUERBLINKEN|TIPPBLINKEN|FAS_RICHTUNGSBLINKEN_\w+)_LINKS$/.test(String(active))) return 'left';
    if (RIGHT.indexOf(active) >= 0 || /^(DAUERBLINKEN|TIPPBLINKEN|FAS_RICHTUNGSBLINKEN_\w+)_RECHTS$/.test(String(active))) return 'right';
    if (control === 0 || active === 0 || active === 'BLINKEN_AUS') return 'off';
    return null;
}

const smooth = u => { u = Math.max(0, Math.min(1, u)); return u * u * (3 - 2 * u); };

function fill(phase) {
    if (phase < HALF_MS) return { part: smooth(phase / FILL_MS), light: 1 };
    return { part: 1, light: Math.max(0, 1 - (phase - HALF_MS) / OUT_MS) };
}
const pulse = phase => 0.35 + 0.65 * (0.5 - 0.5 * Math.cos(2 * Math.PI * (phase / CYCLE_MS + 0.25)));

/** How long the picture stays as it is at this phase: 0 while it moves. */
function restOf(phase) {
    if (phase >= FILL_MS && phase < HALF_MS) return HALF_MS - phase;
    return phase >= HALF_MS + OUT_MS ? CYCLE_MS - phase : 0;
}

module.exports = { indicator, unwrap, field, number, smooth, fill, pulse, restOf, HALF_MS, CYCLE_MS };
