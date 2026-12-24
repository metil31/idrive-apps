'use strict';
// The driving modes the M1 and M2 buttons go through, on a make-believe car: Sport > XtraBoost > Individual > Sport.
const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module'), load = Module._load;
let app;
Module._load = function (name, parent, isMain) {
    if (name === './kit/mgu') return { run: value => { app = value; } };
    return load.call(this, name.startsWith('./kit/') ? require('path').join(__dirname, '../runtime', name.slice(6)) : name, parent, isMain);
};
const { createCycle, modeOf, BOOST_RAW, TRIES, TRY_MS, SETTLE_MS } = require('../../apps/mode_buttons/cycle');
require('../../apps/mode_buttons/main');

assert.deepStrictEqual([modeOf({ actualValueModeDrivingExperience: 'PHEV_SPORT_STANDARD' }), modeOf(16), modeOf('BOOST').key, modeOf(28).key, modeOf('SIGNAL_UNBEFUELLT'), modeOf(63), modeOf(undefined), modeOf('ADAPTIVE').key],
    [{ key: 'sport', raw: 'PHEV_SPORT_STANDARD' }, { key: 'individual', raw: 16 }, 'boost', 'boost', null, null, null, null]);

/** A car with BMW's own order on each button, that takes the requests it knows. */
function car(lists, more = {}, boost = 'BOOST') {
    const M1 = ['PHEV_SPORT_STANDARD', boost, 'PHEV_SPORT_INDIVIDUAL'], M2 = ['PHEV_HYBRID_STANDARD', 'PHEV_HYBRID_ECO'];
    const it = { time: 0, mode: 'PHEV_HYBRID_STANDARD', boost: null, sent: [], timers: [], seen: [], refuses: [], late: false };
    // each kind of mode comes back as it was last used, as in the X3
    const kind = mode => /SPORT|BOOST$/.test(mode) ? 'sport' : /ELECTRIC|BATTERY/.test(mode) ? 'electric' : 'hybrid', last = {};
    const go = mode => { it.mode = mode; last[kind(mode)] = mode; it.seen.push(mode); it.cycle.heard({ actualValueModeDrivingExperience: mode }); };
    it.go = go;
    it.cycle = createCycle(Object.assign({
        list: button => lists[button] || [], learned: () => it.boost, learn: raw => { it.boost = raw; }, changed() {}, now: () => it.time,
        send: async raw => { it.sent.push(raw); if (!it.late && !it.refuses.includes(raw) && it.mode !== raw) go(raw); },
        setTimeout: (fn, ms) => { const timer = { fn, at: it.time + ms }; it.timers.push(timer); return timer; },
        clearTimeout: timer => { it.timers = it.timers.filter(other => other !== timer); },
    }, more));
    it.wait = async ms => {
        const end = it.time + ms;
        for (;;) {
            await new Promise(resolve => setImmediate(resolve));
            const next = it.timers.filter(timer => timer.at <= end).sort((a, b) => a.at - b.at)[0];
            if (!next) break;
            it.timers = it.timers.filter(timer => timer !== next); it.time = next.at; next.fn();
        }
        it.time = end;
    };
    const press = family => async () => { go(family.includes(it.mode) ? family[(family.indexOf(it.mode) + 1) % family.length] : last[kind(family[0])] || family[0]); await it.wait(600); return it.mode; };
    it.m1 = press(M1); it.m2 = press(M2); it.both = () => /ELECTRIC/.test(it.mode) ? it.m2() : (go('PHEV_ELECTRIC_STANDARD'), it.wait(600).then(() => it.mode));
    it.begin = async () => { it.cycle.setReady(true); go(it.mode); await it.wait(SETTLE_MS + 100); it.seen.length = 0; };
    return it;
}

(async () => {
    // an X3 30e: XtraBoost is PHEV_SPORT_PLUS, right from the first press
    let it = car({ m1: ['boost', 'individual'] }, {}, 'PHEV_SPORT_PLUS');
    await it.begin();
    const first = [];
    for (let i = 0; i < 4; i++) first.push(await it.m1());
    assert.deepStrictEqual(first, ['PHEV_SPORT_PLUS', 'PHEV_SPORT_INDIVIDUAL', 'PHEV_SPORT_PLUS', 'PHEV_SPORT_INDIVIDUAL']);
    assert.deepStrictEqual(it.sent, [BOOST_RAW, BOOST_RAW]);
    // a car that calls it BOOST: its button teaches the name
    it = car({ m1: ['boost', 'individual'] }); it.refuses = ['PHEV_SPORT_PLUS'];
    await it.begin();
    await it.m1(); await it.wait(TRIES * TRY_MS + 100);
    assert.strictEqual(it.mode, 'PHEV_SPORT_STANDARD');
    assert.strictEqual(await it.m1(), 'BOOST');
    assert.strictEqual(it.boost, 'BOOST');
    it.sent.length = 0;
    const round = [];
    for (let i = 0; i < 5; i++) round.push(await it.m1());
    assert.deepStrictEqual(round, ['PHEV_SPORT_INDIVIDUAL', 'BOOST', 'PHEV_SPORT_INDIVIDUAL', 'BOOST', 'PHEV_SPORT_INDIVIDUAL']);
    assert.deepStrictEqual(it.sent, ['BOOST', 'BOOST'], 'only where BMW would stop at Sport');
    // M2 is the car's own; back on M1 the first one again
    assert.strictEqual(await it.m2(), 'PHEV_HYBRID_STANDARD');
    assert.strictEqual(await it.m2(), 'PHEV_HYBRID_ECO');
    assert.strictEqual(await it.both(), 'PHEV_ELECTRIC_STANDARD');
    assert.strictEqual(await it.both(), 'PHEV_HYBRID_ECO', 'both again: back to the last hybrid mode');
    assert.strictEqual(await it.m1(), 'PHEV_SPORT_INDIVIDUAL', 'the last Sport mode, one of the list');
    // both together go to Electric whatever M2's list says; with a list of their own they follow it
    it = car({ m1: ['boost', 'individual'], m2: ['hybrid'] });
    await it.begin();
    assert.deepStrictEqual([await it.both(), await it.m2(), it.sent], ['PHEV_ELECTRIC_STANDARD', 'PHEV_HYBRID_STANDARD', []]);
    it = car({ both: ['battery'] });
    await it.begin();
    assert.deepStrictEqual([await it.both(), await it.m2(), it.sent], ['PHEV_BATTERYCONTROL', 'PHEV_HYBRID_STANDARD', ['PHEV_BATTERYCONTROL']]);
    // Sport shows for a moment while the second button goes down: Electric wins
    it = car({ m1: ['boost', 'individual'] }); it.boost = 'BOOST'; it.late = true;
    await it.begin();
    it.go('PHEV_SPORT_STANDARD'); it.go('PHEV_ELECTRIC_STANDARD'); await it.wait(5000);
    assert.deepStrictEqual([it.mode, it.cycle.waiting(), it.timers.length], ['PHEV_ELECTRIC_STANDARD', null, 0]);
    // the other way round, and an own list for M2 without Battery Control
    it = car({ m1: ['individual', 'boost'], m2: ['electric', 'hybrid'] }); it.boost = 'BOOST';
    await it.begin();
    const mixed = [];
    for (const button of ['m1', 'm1', 'm1', 'm2', 'm2', 'm2', 'm1']) mixed.push(await it[button]());
    assert.deepStrictEqual(mixed, ['PHEV_SPORT_INDIVIDUAL', 'BOOST', 'PHEV_SPORT_INDIVIDUAL', 'PHEV_HYBRID_STANDARD', 'PHEV_ELECTRIC_STANDARD', 'PHEV_HYBRID_STANDARD', 'PHEV_SPORT_INDIVIDUAL']);
    // the car does not go to XtraBoost: a few tries, then it is left alone; the next press goes on from there
    it = car({ m1: ['boost', 'individual'] }); it.boost = 'BOOST'; it.refuses = ['BOOST'];
    await it.begin();
    await it.m1(); await it.wait(TRIES * TRY_MS + 100);
    assert.deepStrictEqual([it.sent.length, it.mode, it.cycle.state.problem, it.timers.length], [TRIES, 'PHEV_SPORT_STANDARD', 'boost', 0]);
    // a second press while the first request is still on its way
    it = car({ m1: ['boost', 'individual'] }); it.boost = 'BOOST'; it.late = true;
    await it.begin();
    it.go('PHEV_SPORT_STANDARD'); await it.wait(300);
    it.go('BOOST'); await it.wait(300);
    assert.strictEqual(it.cycle.waiting(), null);
    it.go('PHEV_SPORT_INDIVIDUAL'); await it.wait(5000);
    assert.strictEqual(it.sent.length, 1);
    // what the car says as it starts is no press, and nothing is asked for while it is not ready
    it = car({ m1: ['individual'], m2: ['electric'] });
    it.cycle.setReady(false); it.cycle.heard('PHEV_SPORT_STANDARD');
    it.cycle.setReady(true); it.cycle.heard('PHEV_SPORT_STANDARD'); it.time = 1000; it.cycle.heard('PHEV_HYBRID_STANDARD');
    await it.wait(5000);
    assert.deepStrictEqual(it.sent, []);
    it.cycle.setReady(false); it.cycle.heard('PHEV_SPORT_STANDARD'); await it.wait(5000);
    assert.deepStrictEqual(it.sent, []);
    // the car said its mode before it was ready: the first press counts all the same
    it = car({ m1: ['individual'] });
    it.cycle.setReady(false); it.go('PHEV_HYBRID_STANDARD'); it.cycle.setReady(true); it.time = 6000;
    assert.strictEqual(await it.m1(), 'PHEV_SPORT_INDIVIDUAL');
    // started in a car already running, whose state never comes
    it = car({ m1: ['individual'] });
    it.go('PHEV_HYBRID_STANDARD'); it.time = 6000;
    assert.deepStrictEqual([await it.m1(), it.cycle.ready(), it.cycle.state.answer], ['PHEV_SPORT_INDIVIDUAL', null, 'reached']);
    // a car that says its modes as numbers is asked in numbers; the menu's own request, and an error it shows
    it = car({});
    it.cycle.heard(17); it.cycle.test('boost'); await it.wait(100);
    assert.deepStrictEqual(it.sent, [23]);
    it = car({}, { send: async () => { throw new Error('refused'); } });
    it.go('PHEV_HYBRID_STANDARD'); it.cycle.test('boost'); await it.wait(100);
    assert.strictEqual(it.cycle.state.answer, 'refused');
    // Sport Plus's name is not taken for XtraBoost once XtraBoost is known by another
    it = car({ m1: ['boost', 'individual'] }); it.boost = 'BOOST';
    await it.begin(); it.go('PHEV_HYBRID_STANDARD'); it.go('PHEV_SPORT_PLUS'); await it.wait(3000);
    assert.deepStrictEqual([it.boost, it.sent, it.cycle.mode()], ['BOOST', [], null]);
    it.go('PHEV_SPORT_STANDARD'); await it.wait(300); it.go('PHEV_SPORT_PLUS'); await it.wait(3000);
    assert.strictEqual(it.boost, 'BOOST', 'not even right after Sport');

    // the app itself: off until switched on, the rows and the request
    const spec = require('../../apps/mode_buttons/app.json'), values = new Map(spec.settings.map(entry => [entry.key, entry.default])), heard = [];
    const settings = { get: key => values.get(key), set(key, value) { values.set(key, value); heard.forEach(fn => fn(key, value)); }, onChange: fn => heard.push(fn) };
    const hooks = {}, sets = [], bus = new EventEmitter();
    const signals = { watch: async (iface, instance, fields) => { Object.assign(hooks, fields); return { proxy: { iface }, shutdown: async () => {} }; },
        set: async (proxy, field, value) => { assert.strictEqual(proxy.iface, 'de.bmw.infotainment.drivingexcitement.FES'); sets.push([field, value.operationTargetModeDrivingExperience]); } };
    const service = app.background({ app: bus, settings, signals, log: { warn() {} } });
    const actions = {}, texts = {}, rows = {}, items = spec.screens[0].items;
    const ui = { onClick: (id, fn) => { assert.ok(id === 'APP_LANGUAGE' || items.some(item => item[1] === id), id); actions[id] = fn; }, onVisible() {}, isVisible: () => true, comp: () => null,
        text: (id, value) => { texts[id] = value; }, checked: (id, value) => { rows[id] = value; }, selected: (id, value) => { rows[id] = value; }, cells() {} };
    app.start({ app: bus, ui, settings, spec, background: service });
    assert.deepStrictEqual([rows.MB_ON, rows.MB_M1_1, rows.MB_M1_2, rows.MB_M2_1], [false, 1, 2, 0]);
    for (const item of items.filter(entry => entry[0] === 'dropdown')) assert.strictEqual(item[3].length, spec.config.menuRomanian[item[1]][1].length);
    await new Promise(resolve => setImmediate(resolve));
    hooks.VehicleCondition({ statusConditionVehicle: 10 });
    const start = Date.now();
    hooks.statusFESVehicleDynamicSwitchHMI({ actualValueModeDrivingExperience: 'PHEV_HYBRID_STANDARD' });
    await new Promise(resolve => setTimeout(resolve, SETTLE_MS + 100 - (Date.now() - start)));
    values.set('boostValue', '"BOOST"');
    hooks.statusFESVehicleDynamicSwitchHMI({ actualValueModeDrivingExperience: 'PHEV_SPORT_STANDARD' });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepStrictEqual(sets, [], 'off: as BMW made it');
    actions.MB_ON();
    hooks.statusFESVehicleDynamicSwitchHMI({ actualValueModeDrivingExperience: 'PHEV_HYBRID_STANDARD' });
    hooks.statusFESVehicleDynamicSwitchHMI({ actualValueModeDrivingExperience: 'PHEV_SPORT_STANDARD' });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepStrictEqual(sets, [['fesVehicleDynamicSwitchHMI', 'BOOST']]);
    assert.ok(/Sport/.test(texts.MB_MODE) && /Hybrid > Sport$/.test(texts.MB_LAST), texts.MB_LAST);
    assert.ok(/READY/.test(texts.MB_READY) && /XtraBoost x1/.test(texts.MB_ASKED), texts.MB_ASKED);
    actions.MB_TEST_2();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepStrictEqual(sets.pop(), ['fesVehicleDynamicSwitchHMI', 'PHEV_SPORT_INDIVIDUAL']);
    actions.MB_M1_1({ row: 2 }); actions.MB_M1_2({ row: 1 });
    assert.deepStrictEqual([values.get('m1First'), values.get('m1Second')], ['individual', 'boost']);
    assert.ok(/BOOST/.test(texts.MB_FORGET));
    actions.MB_FORGET();
    assert.strictEqual(service.learned(), null);
    bus.emit('shutdown');
    console.log('M1 / M2 buttons: lists, learning XtraBoost, refusals, quick presses and the menu pass');
})().catch(error => { console.error(error); process.exit(1); });
