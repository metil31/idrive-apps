'use strict';

/**
 * carplay-keys.js - the controller's NAV and MAP keys open CarPlay (Waze, when it was the last app there) instead of
 * BMW's map. What the car reports and what it needs was found by shakhid for iDrive Buttons
 * (https://github.com/shakhid/idrive7-apps, MIT), tested on a G30.
 *
 * The car opens its own map on the press. A key let go before HOLD_MS asks CarPlay for the screen, and again at REPEATS:
 * one request can get lost while the car's map is still opening. A key held longer is left to the car, which is the way
 * to BMW's map. Any other key ends the asking: the driver went elsewhere.
 */
const CCU = 'de.bmw.infotainment.controlelements.FrontCCU';
const CARPLAY = 'de.bmw.infotainment.a4a.carplay.CarPlayManager', INSTANCE = 'CarPlayManagerInst1';
const KEYS = { frontOperationButton6: 'keyNav', frontOperationButton7: 'keyMap' };
const SHORT = 'TASTE_KURZ_GEDRUECKT', LONG = 'TASTE_LANG_GEDRUECKT';
const HOLD_MS = 700, REPEATS = [500, 1200, 2000], RETRY_MS = 10000;
const REPORT_MS = 300;      // the car may say its map took the screen this long before it reports the press

/** o: { get(key), request() -> Promise, log } and, for tests, now, setTimeout, clearTimeout */
function createKeys(o) {
    const now = o.now || Date.now, later = o.setTimeout || setTimeout, cancel = o.clearTimeout || clearTimeout;
    const was = {}, down = {};
    let timers = [], owner = null, ownerAt = 0, before = null, result = null;
    const end = () => { timers.forEach(cancel); timers = []; };
    const pressed = state => state === SHORT || state === LONG;
    const onCarPlay = () => owner === 'PROJECTED' || before === 'PROJECTED' && now() - ownerAt <= REPORT_MS;

    function ask() {
        Promise.resolve().then(o.request).then(reply => {
            const error = reply && reply.RequestProjectedScreenError;
            result = !error || error === 'NO_ERROR' ? 'ok' : 'refused';
        }).catch(error => { result = 'refused'; o.log.warn('CarPlay screen: ' + (error && error.message || error)); });
    }
    function open() {
        end();
        ask();
        REPEATS.forEach((ms, index) => timers.push(later(() => {
            // the last one only while CarPlay is not back
            if (result !== 'refused' && (index < REPEATS.length - 1 || owner !== 'PROJECTED')) ask();
        }, ms)));
    }
    return {
        onButtons(value) {
            if (!value || typeof value !== 'object') return;
            for (const button of Object.keys(value)) {
                if (!/^frontOperationButton/.test(button)) continue;
                const state = value[button], is = pressed(state), had = pressed(was[button]), key = KEYS[button];
                was[button] = state;
                if (is && !had) {
                    end();
                    const leave = !key || !o.get(key) || o.get('keySecond') && onCarPlay();
                    down[button] = leave ? null : { at: now(), long: false };
                }
                if (state === LONG && down[button]) down[button].long = true;
                if (!is && had && down[button]) {
                    const { at, long } = down[button];
                    down[button] = null;
                    if (!long && now() - at < HOLD_MS) open();
                }
            }
        },
        onScreen(value) {
            const next = value && typeof value === 'object' ? value.screenOwner : value;
            if (next !== 'NATIVE' && next !== 'PROJECTED' || next === owner) return;
            before = owner; owner = next; ownerAt = now();
        },
        result: () => result,
        stop: end,
    };
}

function startKeys({ signals, settings, log, app }, watchRetry) {
    let proxy = null, opening = null, stopped = false, seen = false, timer = null;
    function connect() {
        if (proxy) return Promise.resolve(proxy);
        if (!opening) {
            opening = signals.proxy(CARPLAY, INSTANCE).then(async next => {
                await signals.on(next, 'onScreenChange', keys.onScreen, log);
                proxy = next; opening = null;
                if (stopped && proxy.shutdown) proxy.shutdown();
                return proxy;
            }).catch(error => { opening = null; throw error; });
        }
        return opening;
    }
    const keys = createKeys({ log, get: key => settings.get(key),
        request: () => connect().then(next => signals.call(next, 'requestProjectedScreen', { url: '' }, 4000)) });
    const attach = left => connect().catch(error => {
        if (!stopped && left) { timer = setTimeout(() => attach(left - 1), RETRY_MS); if (timer.unref) timer.unref(); }
        else log.warn('CarPlay keys: ' + (error && error.message || error));
    });
    attach(5);
    const buttons = watchRetry(signals, CCU, '1', { statusPushButtonsState: value => { seen = true; keys.onButtons(value); } }, log);
    app.on('shutdown', () => {
        stopped = true;
        clearTimeout(timer);
        keys.stop();
        buttons.stop();
        if (proxy && proxy.shutdown) proxy.shutdown();
    });
    return { status: () => !seen ? 'waiting' : keys.result() || 'ready' };
}

const STATUS = {
    waiting: ['Waiting for the controller keys', 'Asteapta butoanele controllerului'],
    ready: ['Ready: press NAV or MAP', 'Pregatit: apasa NAV sau MAP'],
    ok: ['CarPlay answered the last press', 'CarPlay a raspuns la ultima apasare'],
    refused: ['CarPlay refused: is the phone connected?', 'CarPlay a refuzat: telefonul e conectat?'],
};
const ROWS = { HR_KEY_NAV: 'keyNav', HR_KEY_MAP: 'keyMap', HR_KEY_SECOND: 'keySecond' };

function wireKeys({ ui, settings, app, language, background }) {
    let timer = null;
    function render() {
        if (!ui.isVisible('HUD_KEYS')) return;
        language.render('HUD_KEYS');
        Object.keys(ROWS).forEach(row => ui.checked(row, !!settings.get(ROWS[row])));
        ui.text('HR_KEY_STATUS', language.t(...STATUS[background ? background.status() : 'waiting']));
    }
    Object.keys(ROWS).forEach(row => ui.onClick(row, () => { settings.set(ROWS[row], !settings.get(ROWS[row])); render(); }));
    ui.onClick('HR_OPEN_KEYS', () => ui.open('HUD_KEYS'));
    ui.onVisible((name, open) => {
        if (name !== 'HUD_KEYS') return;
        clearInterval(timer);
        if (open) { render(); timer = setInterval(render, 1000); }
    });
    app.on('shutdown', () => clearInterval(timer));
}

module.exports = { createKeys, startKeys, wireKeys, HOLD_MS };
