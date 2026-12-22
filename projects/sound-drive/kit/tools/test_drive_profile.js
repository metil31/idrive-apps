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
    app.emit('shutdown');
    console.log('Drive profiles: modes, Sport / Comfort layouts, hiding and menu editing pass');
}

main().catch(error => { console.error(error); process.exit(1); });
