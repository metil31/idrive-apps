'use strict';

/**
 * cycle.js - which driving mode a press of the SPORT (M1) or the hybrid button (M2) should end in. No car code here.
 *
 * The app cannot see the buttons, only the mode the car goes to: a change into a Sport mode is a press of M1, into any
 * other one a press of M2. When that mode is not the next one of the button's own list, the next one is asked for.
 * XtraBoost and Sport Plus are different modes, and the unit's name for XtraBoost is not certain: it is learned from
 * the car the first time the driver goes there with the button, and never asked for before that.
 */

// the plug-in hybrid's modes: [key, the car's name, its number]
const MODES = [
    ['sport', 'PHEV_SPORT_STANDARD', 15], ['individual', 'PHEV_SPORT_INDIVIDUAL', 16],
    ['hybrid', 'PHEV_HYBRID_STANDARD', 17], ['hybridEco', 'PHEV_HYBRID_ECO', 18], ['hybridComfort', 'PHEV_HYBRID_COMFORT', 19],
    ['electric', 'PHEV_ELECTRIC_STANDARD', 20], ['electricIndividual', 'PHEV_ELECTRIC_INDIVIDUAL', 21], ['battery', 'PHEV_BATTERYCONTROL', 22],
];
const BOOST = 'boost', BOOST_NAMES = ['BOOST', '28', 'PHEV_SPORT_PLUS', '23'];
const SPORTS = ['sport', 'individual', BOOST];
const TRIES = 3, TRY_MS = 1500, SETTLE_MS = 4000;

/** The mode as the car says it: { key, raw }; key null for one this app does not know, null for no value. */
function modeOf(value) {
    let raw = value !== null && typeof value === 'object' ? value.actualValueModeDrivingExperience : value;
    if (raw !== null && typeof raw === 'object') raw = raw.name || raw.value;
    if (typeof raw !== 'number' && typeof raw !== 'string' || /^(INITIALISIERUNG|SIGNAL_|RESERVIERT)|^(0|63)$/.test(String(raw)) || raw === '') return null;
    const text = String(raw), known = MODES.find(([, name, number]) => text === name || text === String(number));
    return { key: known ? known[0] : BOOST_NAMES.includes(text) ? BOOST : null, raw };
}

/**
 * deps: { list(button) -> the button's modes in turn ([] leaves it to the car), learned() -> the raw XtraBoost value or
 * null, learn(raw), send(raw) -> Promise, changed(), setTimeout, clearTimeout, now() }
 */
function createCycle(deps) {
    let ready = false, since = 0, current = null, reported = null, wish = null;
    const history = [];
    const state = { problem: null };

    const drop = () => { if (wish) deps.clearTimeout(wish.timer); wish = null; };

    function rawOf(key) {
        if (key === BOOST) { const raw = deps.learned(); return raw === undefined || raw === '' ? null : raw; }
        return MODES.find(mode => mode[0] === key)[1];
    }

    function ask() {
        const mine = wish;
        if (!mine) return;
        if (mine.tries >= TRIES) {
            // the car does not go there now (an empty battery, say): it stays where it is
            state.problem = mine.key;
            drop();
            current = reported;
            deps.changed();
            return;
        }
        mine.tries++;
        mine.timer = deps.setTimeout(ask, TRY_MS);
        Promise.resolve().then(() => deps.send(mine.raw)).catch(() => {});
    }

    function press(landed) {
        const button = SPORTS.includes(landed) ? 'm1' : 'm2', list = deps.list(button), from = current;
        current = landed;
        if (!list.length) return;
        const at = list.indexOf(from);
        if (at < 0 && landed === BOOST) return;             // straight into XtraBoost: the driver means it
        const next = list[(at + 1) % list.length];
        if (next === landed) return;
        const raw = rawOf(next);
        if (raw === null) { state.problem = 'learn'; return; }
        current = next;
        wish = { key: next, raw, tries: 0, timer: null };
        ask();
    }

    return {
        state, history,
        mode: () => reported,
        waiting: () => wish && wish.key,
        /** The car is ready to drive, or no longer. What it says right after is where it starts, not a press. */
        setReady(on) {
            if (on === ready) return;
            ready = on;
            since = deps.now();
            drop();
            current = reported = null;
            state.problem = null;
            deps.changed();
        },
        heard(value) {
            const mode = modeOf(value);
            if (!mode || !ready) return;
            const { raw } = mode, before = reported, boost = deps.learned();
            // of the two names only the learned one is XtraBoost; the other is Sport Plus, which is left alone
            const key = mode.key === BOOST && boost !== null && boost !== raw ? null : mode.key;
            if (key !== null && key === before) return;
            // the button goes from Sport to XtraBoost: this is what the car calls it
            if (key === BOOST && before === 'sport' && !wish && boost === null) deps.learn(raw);
            reported = key;
            history.push(key === null ? String(raw) : key);
            if (history.length > 6) history.shift();
            if (wish && key === wish.key) { drop(); state.problem = null; }
            else if (before === null || deps.now() - since < SETTLE_MS || key === null) { drop(); current = key; }
            else { drop(); state.problem = null; press(key); }
            deps.changed();
        },
        stop: drop,
    };
}

module.exports = { createCycle, modeOf, MODES, BOOST, TRIES, TRY_MS, SETTLE_MS };
