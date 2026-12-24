'use strict';

// Layouts that follow the driving mode (kit/runtime/drive-profile.js): Sport keeps the app's own settings,
// Comfort is the same, its own or hidden; the menu edits either while the display shows the one being edited.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { driveProfiles, driveModeOf, driveGroupOf, CLOSE_MS } = require('../runtime/drive-profile');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// the same module in both kits
assert.strictEqual(fs.readFileSync(path.join(__dirname, '../runtime/drive-profile.js'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '../../../speed-limit/kit/runtime/drive-profile.js'), 'utf8'), 'both kits carry the same drive-profile.js');

// driving modes as the car sends them
// only XtraBoost uses the 'sport' layout; Sport, Sport+ and every calmer mode use Comfort's
for (const [raw, mode] of [[28, 'sport'], ['XTRABOOST', 'sport'], [1, 'comfort'], [2, 'comfort'], [3, 'comfort'], [15, 'comfort'], [4, 'comfort'], [5, 'comfort'],
    [7, 'comfort'], [10, 'comfort'], [17, 'comfort'], [22, 'comfort'], ['SPORT_DYNAMIC', 'comfort'], ['PHEV_SPORT_PLUS', 'sport'], ['PHEV_SPORT', 'comfort'], ['SPORT_EXPERT', 'comfort'], ['ECO_PRO_EFFICIENT', 'comfort'],
    ['COMFORT', 'comfort'], ['HYBRID', 'comfort'], [0, null], [63, null], [null, null], [{ actualValueModeDrivingExperience: 4 }, 'comfort']]) {
    assert.strictEqual(driveModeOf(raw), mode, 'mode ' + JSON.stringify(raw));
}

for (const [raw, group] of [[28, 'boost'], [23, 'boost'], ['PHEV_SPORT_PLUS', 'boost'], [1, 'sport'], [16, 'sport'], ['SPORT_DYNAMIC', 'sport'], ['PHEV_SPORT_STANDARD', 'sport'], [4, 'comfort'], [17, 'comfort'],
    ['PHEV_HYBRID_STANDARD', 'comfort'], [22, 'comfort'], [20, 'electric'], [{ actualValueModeDrivingExperience: 'PHEV_ELECTRIC_STANDARD' }, 'electric'], [63, null], [null, null]]) {
    assert.strictEqual(driveGroupOf(raw), group, 'group ' + JSON.stringify(raw));
}

function settingsOf(values) {
    const listeners = [];
    return {
        values,
        get: key => values[key],
        set: (key, value) => { values[key] = value; listeners.forEach(fn => fn(key, value)); },
        onChange: fn => listeners.push(fn),
    };
}

async function main() {
    const base = settingsOf({ x: 10, y: 20, hud: true, menuLanguage: 'en', comfortMode: 'same', comfortSetup: '{}', driveProfileEdit: '' });
    const hooks = {};
    const app = new EventEmitter();
    const signals = { watch: async (iface, instance, fields) => { assert.strictEqual(iface, 'de.bmw.infotainment.drivingexcitement.FES'); Object.assign(hooks, fields); return { shutdown() {} }; } };
    const p = driveProfiles({ settings: base, signals, app, log: { warn() {}, error() {} } }, { keys: ['x', 'y', 'hud'], enables: ['hud'] });
    assert.strictEqual(driveProfiles({ settings: base }, {}), p, 'one set of profiles a settings object (background and menu share it)');
    await new Promise(resolve => setImmediate(resolve));
    const seen = [];
    p.live.onChange(key => seen.push(key));

    // unknown mode: Sport, the app's own settings
    assert.strictEqual(p.live.get('x'), 10);
    hooks.statusFESVehicleDynamicSwitchHMI({ actualValueModeDrivingExperience: 4 });
    assert.strictEqual(p.drive(), 'comfort');
    assert.deepStrictEqual(seen, ['_profile'], 'a change of mode reaches the display');
    assert.strictEqual(p.live.get('x'), 10, 'Comfort "same as Sport"');
    hooks.statusFESVehicleDynamicSwitchHMI({ actualValueModeDrivingExperience: 63 });
    assert.strictEqual(p.drive(), 'comfort', 'a value that is not a mode keeps the last one');

    // hidden in Comfort: the switch reads off while driving, the menu still sees it
    base.set('comfortMode', 'hide');
    assert.strictEqual(p.live.get('hud'), false);
    assert.strictEqual(p.menu.get('hud'), true);
    assert.strictEqual(p.live.get('x'), 10);
    hooks.statusFESVehicleDynamicSwitchHMI({ actualValueModeDrivingExperience: 'SPORT_DYNAMIC' });
    assert.strictEqual(p.live.get('hud'), false, 'Sport uses the Comfort layout');
    hooks.statusFESVehicleDynamicSwitchHMI({ actualValueModeDrivingExperience: 28 });
    assert.strictEqual(p.live.get('hud'), true, 'XtraBoost stays shown');

    // the menu: rows, editing Comfort gives it a layout of its own, Sport is untouched
    const clicks = {}, out = {};
    let visible;
    const ui = {
        onClick: (id, fn) => { clicks[id] = fn; },
        onVisible: fn => { visible = fn; },
        selected: (id, v) => { out[id] = v; },
        text: (id, v) => { out[id] = v; },
    };
    const rows = p.wire({ ui, t: en => en });
    visible('MAIN', true);
    rows.render(true);
    assert.deepStrictEqual([out.DM_EDIT, out.DM_COMFORT], [0, 2], 'editing the mode driven (Sport), Comfort hidden');
    assert.ok(/Driving mode: XtraBoost \(28\)/.test(out.DM_STATUS) && /Hidden in Comfort/.test(out.DM_STATUS), out.DM_STATUS);
    clicks.DM_EDIT({ row: 1 });
    assert.strictEqual(p.live.get('hud'), false, 'while the menu edits Comfort the display shows Comfort (hidden)');
    p.menu.set('x', 50);
    assert.strictEqual(base.get('x'), 10, "Sport's value stays");
    assert.strictEqual(base.get('comfortMode'), 'own', 'editing a hidden Comfort makes it its own');
    assert.deepStrictEqual(JSON.parse(base.get('comfortSetup')), { x: 50, y: 20, hud: true }, "Comfort starts from Sport's layout");
    assert.deepStrictEqual([p.live.get('x'), p.live.get('hud')], [50, true], 'the display follows the layout being edited');
    rows.render();
    assert.strictEqual(out.DM_COMFORT, 1);

    // a change of page keeps the layout being edited
    visible('MAIN', false);
    visible('SUB', true);
    assert.strictEqual(p.live.get('x'), 50, 'a page outside the list does not count, but the close waits');
    await wait(CLOSE_MS + 50);
    // menu closed: the display follows the car again (Sport)
    assert.strictEqual(p.live.get('x'), 10);
    hooks.statusFESVehicleDynamicSwitchHMI(7);
    assert.strictEqual(p.live.get('x'), 50, 'Eco Pro uses Comfort');
    // the menu opens on the layout of the mode driven
    visible('MAIN', true);
    rows.render();
    assert.strictEqual(out.DM_EDIT, 1);
    clicks.DM_EDIT({ row: 0 });
    p.menu.set('x', 30);
    assert.deepStrictEqual([base.get('x'), JSON.parse(base.get('comfortSetup')).x], [30, 50]);
    // back to "same": Comfort shows Sport's layout, its own is kept for later
    clicks.DM_COMFORT({ row: 0 });
    visible('MAIN', false);
    await wait(CLOSE_MS + 50);
    assert.strictEqual(p.live.get('x'), 30);
    clicks.DM_COMFORT({ row: 1 });
    assert.strictEqual(p.live.get('x'), 50, 'its own layout comes back');
    // keys outside the profile are shared
    p.menu.set('menuLanguage', 'ro');
    assert.strictEqual(base.get('menuLanguage'), 'ro');
    // after a change of mode the cluster waits, the HUD does not
    const own = { hudX: 1, clusterX: 1, hud: true, cluster: true, show: 'both', on: true, comfortMode: 'own', driveProfileEdit: '',
        comfortSetup: JSON.stringify({ hudX: 2, clusterX: 2, hud: true, cluster: true, show: 'hud', on: true }), switchDelay: 500, switchHide: false };
    const start = (more, options) => {
        const store = settingsOf(Object.assign({}, own, more)), heard = {};
        const made = driveProfiles({ settings: store, signals: { watch: async (i, n, fields) => { Object.assign(heard, fields); return { shutdown() {} }; } } }, Object.assign({
            keys: ['hudX', 'clusterX', 'hud', 'cluster', 'show', 'on'], enables: ['hud', 'cluster', 'on'], cluster: ['clusterX', 'cluster'], output: { show: 'show', enabled: 'on' } }, options));
        made.events = 0;
        made.live.onChange(() => made.events++);
        return { made, store, go: mode => made.receive(mode), all: () => ['hudX', 'clusterX', 'cluster', 'show', 'on'].map(key => made.live.get(key)) };
    };
    let car = start();
    car.go(4);
    assert.deepStrictEqual(car.all(), [2, 2, true, 'hud', true], 'the first mode the car says is not a change');
    car.go(28);
    assert.deepStrictEqual(car.all(), [1, 2, true, 'hud', true], 'the HUD is there, the cluster keeps its layout');
    assert.strictEqual(car.made.live.boost(), true);
    assert.strictEqual(car.made.menu.get('clusterX'), 1);
    await wait(560);
    assert.deepStrictEqual([car.all(), car.made.events], [[1, 1, true, 'both', true], 3], 'and then it follows');
    car.go(4);
    assert.deepStrictEqual(car.all(), [2, 1, true, 'both', true]);
    car.go(28);
    assert.deepStrictEqual(car.all(), [1, 1, true, 'both', true], 'back again meanwhile: nothing left to wait for');
    // nothing shown on the cluster until then
    car = start({ switchHide: true });
    car.go(28); car.go(4);
    assert.deepStrictEqual(car.all(), [2, 1, false, 'hud', true]);
    car.go(28);
    assert.deepStrictEqual(car.all(), [1, 2, false, 'hud', true].map((v, i) => i === 1 ? car.made.live.get('clusterX') : v));
    await wait(560);
    assert.deepStrictEqual(car.all(), [1, 1, true, 'both', true]);
    car = start({ show: 'cluster', switchHide: true, comfortSetup: JSON.stringify({ show: 'cluster', clusterX: 5 }) });
    car.go(28); car.go(4);
    assert.deepStrictEqual([car.made.live.get('show'), car.made.live.get('on')], ['none', false], 'on neither display');
    // an app that draws only on the cluster: its look of XtraBoost waits too
    car = start({}, { cluster: 'all', output: null, groups: true });
    car.go('PHEV_ELECTRIC_STANDARD'); car.go(28);
    assert.deepStrictEqual([car.made.live.boost(), car.made.live.group(), car.made.live.get('hudX')], [false, 'electric', 2]);
    await wait(560);
    assert.deepStrictEqual([car.made.live.boost(), car.made.live.group(), car.made.live.get('hudX')], [true, 'boost', 1]);
    // with the car: BMW's display takes longer to leave XtraBoost than to enter it
    car = start({ switchDelay: -1 });
    car.go(4); car.go(28);
    await wait(700);
    assert.strictEqual(car.made.live.get('clusterX'), 2);
    await wait(160);
    assert.strictEqual(car.made.live.get('clusterX'), 1);
    car.go(4);
    await wait(850);
    assert.strictEqual(car.made.live.get('clusterX'), 1);
    await wait(160);
    assert.strictEqual(car.made.live.get('clusterX'), 2);
    // fading: out before the display changes, back in the new place after it
    car = start({ switchDelay: -1, switchUntil: 'fade' }, { veil: true });
    const now = () => [car.made.live.veiled(), car.made.live.get('clusterX')];
    car.go(4); car.go(28);
    assert.deepStrictEqual(now(), [false, 2]);
    await wait(300);
    assert.deepStrictEqual(now(), [true, 2]);
    await wait(800);
    assert.deepStrictEqual(now(), [true, 2]);
    await wait(150);
    assert.deepStrictEqual(now(), [false, 1]);
    car.go(4); await wait(300); car.go(28);
    assert.deepStrictEqual(now(), [false, 1], 'back again meanwhile');
    // the same place in both layouts: nothing goes out
    car = start({ switchDelay: -1, switchUntil: 'fade', clusterX: 2, show: 'hud' }, { veil: true });
    car.go(4); car.go(28); await wait(300);
    assert.deepStrictEqual(now(), [false, 2]);
    // no wait chosen, or one layout for all modes
    for (const more of [{ switchDelay: 0 }, { comfortMode: 'same' }]) {
        car = start(more, { cluster: 'all', output: null });
        car.go(4); car.go(28);
        assert.deepStrictEqual([car.made.live.boost(), car.made.live.get('clusterX')], [true, 1]);
    }
    app.emit('shutdown');
    console.log('Drive profiles: modes, Sport / Comfort layouts, hiding and menu editing pass');
}

main().catch(error => { console.error(error); process.exit(1); });
