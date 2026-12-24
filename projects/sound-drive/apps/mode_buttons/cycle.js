'use strict';

/**
 * cycle.js - which driving mode a press of the SPORT (M1) or the hybrid button (M2) should end in. No car code here.
 *
 * The app cannot see the buttons, only the mode the car goes to: a change into a Sport mode is a press of M1, into an
 * Electric one a press of both together, into any other one a press of M2, as with the buttons on the console. When that mode is not the next one of the button's own list, the next one is asked for.
 * Coming from another kind of mode, the car goes back to the last one used of that kind (seen in the car, 2026-12-23):
 * one that is in the list is kept as it is.
 * An X3 30e calls XtraBoost PHEV_SPORT_PLUS (seen in the car, as in drive-profile.js). A car that goes to BOOST from
 * Sport with its button is believed instead, and from then on only the name it used is XtraBoost.
 */

// the plug-in hybrid's modes: [key, the car's name, its number]
const MODES = [
    ['sport', 'PHEV_SPORT_STANDARD', 15], ['individual', 'PHEV_SPORT_INDIVIDUAL', 16],
    ['hybrid', 'PHEV_HYBRID_STANDARD', 17], ['hybridEco', 'PHEV_HYBRID_ECO', 18], ['hybridComfort', 'PHEV_HYBRID_COMFORT', 19],
    ['electric', 'PHEV_ELECTRIC_STANDARD', 20], ['electricIndividual', 'PHEV_ELECTRIC_INDIVIDUAL', 21], ['battery', 'PHEV_BATTERYCONTROL', 22],
];
const BOOST = 'boost', BOOST_RAW = 'PHEV_SPORT_PLUS', BOOST_NAMES = ['BOOST', '28', 'PHEV_SPORT_PLUS', '23'];
const SPORTS = ['sport', 'individual', BOOST], ELECTRICS = ['electric', 'electricIndividual'];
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
    let ready = null, since = deps.now(), numbers = false, current = null, reported = null, wish = null;
    const history = [];
    // for the menu: the last mode asked for, how often, and what came of it ('sent', 'taken', 'reached' or the error)
    const state = { problem: null, asked: null, tries: 0, answer: null };

    const drop = () => { if (wish) deps.clearTimeout(wish.timer); wish = null; };

    function rawOf(key) {
        if (key === BOOST) { const raw = deps.learned(); return raw !== null ? raw : numbers ? 23 : BOOST_RAW; }
        return MODES.find(mode => mode[0] === key)[numbers ? 2 : 1];        // as the car itself says them
    }

    function want(key) {
        drop();
        state.problem = null;
        Object.assign(state, { asked: key, tries: 0, answer: 'sent' });
        current = key;
        wish = { key, raw: rawOf(key), tries: 0, timer: null };
        ask();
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
        state.tries = mine.tries;
        const answer = text => { if (wish === mine) { state.answer = text; deps.changed(); } };
        Promise.resolve().then(() => deps.send(mine.raw)).then(() => answer('taken'), error => answer(String(error && error.message || error)));
    }

    function press(landed) {
        const button = SPORTS.includes(landed) ? 'm1' : ELECTRICS.includes(landed) ? 'both' : 'm2', list = deps.list(button), from = current;
        current = landed;
        if (!list.length) return;
        const at = list.indexOf(from);
        if (at < 0 && (landed === BOOST || list.includes(landed))) return;
        const next = list[(at + 1) % list.length];
        if (next === landed) return;
        want(next);
    }

    return {
        state, history,
        mode: () => reported,
        waiting: () => wish && wish.key,
        ready: () => ready,
        /** Ask for a mode from the menu, to see whether the car takes it. */
        test(key) { if (ready !== false) { want(key); deps.changed(); } },
        /**
         * The car is ready to drive, or no longer. What it says right after is where it starts, not a press. As long as
         * its state is not known at all, the buttons count: the app may have started in a car already running.
         */
        setReady(on) {
            if (on === ready) return;
            ready = on;
            if (!on) since = null;
            else if (since === null) since = deps.now();
            drop();
            current = reported;
            state.problem = null;
            deps.changed();
        },
        heard(value) {
            const mode = modeOf(value);
            if (!mode) return;
            const { raw } = mode, before = reported, boost = deps.learned();
            // once learned, only that name is XtraBoost; the other one is left alone
            const key = mode.key === BOOST && boost !== null && boost !== raw ? null : mode.key;
            numbers = typeof raw === 'number';
            if (key !== null && key === before) return;
            if (ready === false) { reported = current = key; deps.changed(); return; }
            // the button goes from Sport to XtraBoost: this is what the car calls it
            if (key === BOOST && before === 'sport' && !wish && boost === null) deps.learn(raw);
            reported = key;
            history.push(key === null ? String(raw) : key);
            if (history.length > 6) history.shift();
            if (wish && key === wish.key) { drop(); state.problem = null; state.answer = 'reached'; }
            else if (before === null || deps.now() - since < SETTLE_MS || key === null) { drop(); current = key; }
            else { drop(); state.problem = null; press(key); }
            deps.changed();
        },
        stop: drop,
    };
}

module.exports = { createCycle, modeOf, MODES, BOOST, BOOST_RAW, TRIES, TRY_MS, SETTLE_MS };
