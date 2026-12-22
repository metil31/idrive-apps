'use strict';

const assert = require('assert');
const { createKeys, startKeys, wireKeys } = require('../../apps/hud_romania/carplay-keys');

const NAV = 'frontOperationButton6', MAP = 'frontOperationButton7', MEDIA = 'frontOperationButton5';
const UP = 'KEINE_BETAETIGUNG', SHORT = 'TASTE_KURZ_GEDRUECKT', LONG = 'TASTE_LANG_GEDRUECKT';

function bench(options = {}) {
    let at = 0, timers = [], asked = 0;
    const settings = Object.assign({ keyNav: true, keyMap: true, keySecond: false }, options.settings);
    const keys = createKeys({ get: key => settings[key], log: { warn() {} }, now: () => at,
        request: () => { asked++; return options.fail ? Promise.reject(new Error('no phone')) : Promise.resolve({ RequestProjectedScreenError: 'NO_ERROR' }); },
        setTimeout: (fn, ms) => { const timer = { fn, due: at + ms }; timers.push(timer); return timer; },
        clearTimeout: timer => { timers = timers.filter(item => item !== timer); } });
    const flush = () => new Promise(resolve => setImmediate(resolve));
    const wait = async ms => {
        const end = at + ms;
        for (;;) {
            const next = timers.filter(timer => timer.due <= end).sort((a, b) => a.due - b.due)[0];
            if (!next) break;
            at = next.due; timers = timers.filter(timer => timer !== next); next.fn(); await flush();
        }
        at = end; await flush();
    };
    const press = async (button, ms, long) => {
        keys.onButtons({ [button]: SHORT }); await wait(ms);
        if (long) keys.onButtons({ [button]: LONG });
        keys.onButtons({ [button]: UP }); await flush();
    };
    return { keys, wait, press, settings, asked: () => asked };
}

async function test() {
    let b = bench();
    b.keys.onButtons({ [NAV]: SHORT });
    assert.strictEqual(b.asked(), 0, 'nothing on the press: it may become a long one');
    await b.wait(200); b.keys.onButtons({ [NAV]: SHORT }); b.keys.onButtons({ [NAV]: UP }); await b.wait(0);
    assert.strictEqual(b.asked(), 1, 'let go: CarPlay is asked for');
    b.keys.onScreen({ screenOwner: 'PROJECTED' });
    await b.wait(5000);
    assert.strictEqual(b.asked(), 3, 'asked again twice, a request can be lost; not a fourth time with CarPlay there');
    assert.strictEqual(b.keys.result(), 'ok');

    b = bench(); await b.press(MAP, 200); await b.wait(5000);
    assert.strictEqual(b.asked(), 4, 'the last one while CarPlay did not come');
    b = bench(); await b.press(NAV, 900); await b.wait(5000);
    assert.strictEqual(b.asked(), 0, 'held: the BMW map');
    b = bench(); await b.press(NAV, 100, true); await b.wait(5000);
    assert.strictEqual(b.asked(), 0, 'held, as the car says it');
    b = bench(); await b.press(NAV, 200); await b.press(MEDIA, 100); await b.wait(5000);
    assert.strictEqual(b.asked(), 1, 'another key ends it');
    b = bench({ settings: { keyMap: false } }); await b.press(MAP, 200); await b.wait(5000);
    assert.strictEqual(b.asked(), 0, 'switched off');
    b = bench({ fail: true }); await b.press(NAV, 200); await b.wait(5000);
    assert.deepStrictEqual([b.asked(), b.keys.result()], [1, 'refused'], 'no phone: asked once');

    b = bench({ settings: { keySecond: true } });
    b.keys.onScreen('NATIVE'); await b.wait(1000); await b.press(NAV, 200);
    assert.strictEqual(b.asked(), 1);
    b.keys.onScreen('PROJECTED'); await b.wait(5000);
    const before = b.asked();
    b.keys.onScreen('NATIVE'); await b.wait(100); await b.press(NAV, 200); await b.wait(5000);
    assert.strictEqual(b.asked(), before, 'pressed in CarPlay: the BMW map, also when the car reports the map first');
    await b.press(NAV, 200);
    assert.strictEqual(b.asked(), before + 1, 'and back');

    const calls = [], hooks = {}, ends = [];
    let shut = 0;
    const signals = { proxy: async (iface, instance) => ({ iface, instance, shutdown() { shut++; } }), on: async (proxy, name, fn) => { hooks[name] = fn; },
        call: async (proxy, method, params) => { calls.push([proxy.instance, method, params]); return {}; } };
    const service = startKeys({ signals, log: { warn() {} }, app: { on: (name, fn) => ends.push(fn) }, settings: { get: key => key !== 'keySecond' } },
        (s, iface, instance, handlers) => { Object.assign(hooks, handlers); return { stop() {} }; });
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(service.status(), 'waiting');
    hooks.statusPushButtonsState({ [NAV]: UP });
    assert.strictEqual(service.status(), 'ready');
    hooks.statusPushButtonsState({ [NAV]: SHORT }); hooks.statusPushButtonsState({ [NAV]: UP });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepStrictEqual(calls, [['CarPlayManagerInst1', 'requestProjectedScreen', { url: '' }]]);
    assert.strictEqual(service.status(), 'ok');
    ends.forEach(fn => fn());
    assert.strictEqual(shut, 1);

    const clicks = {}, shown = {}, values = { keyNav: true, keyMap: true, keySecond: false };
    let visible;
    wireKeys({ app: { on() {} }, language: { t: (en, ro) => ro, render() {} }, background: service,
        settings: { get: key => values[key], set: (key, value) => { values[key] = value; } },
        ui: { onClick: (id, fn) => { clicks[id] = fn; }, open: name => { shown.open = name; }, isVisible: () => true,
            checked: (id, value) => { shown[id] = value; }, text: (id, value) => { shown[id] = value; }, onVisible: fn => { visible = fn; } } });
    clicks.HR_OPEN_KEYS(); visible('HUD_KEYS', true); clicks.HR_KEY_MAP(); visible('HUD_KEYS', false);
    assert.deepStrictEqual([shown.open, shown.HR_KEY_NAV, shown.HR_KEY_MAP, shown.HR_KEY_STATUS], ['HUD_KEYS', true, false, 'CarPlay a raspuns la ultima apasare']);
    console.log('NAV and MAP keys: short, held, second press, retries and menu checked');
}
test().catch(error => { console.error(error); process.exit(1); });
