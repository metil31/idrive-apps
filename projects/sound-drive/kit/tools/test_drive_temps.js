'use strict';

const assert = require('assert');
const fs = require('fs');
const { EventEmitter } = require('events');
const vm = require('vm');
const path = require('path');
const Module = require('module');
// the app's own modules require the kit as ./kit/... (where the build puts it): point those at the runtime here
const loadModule = Module._load;
Module._load = function (request, parent, isMain) {
    if (request.startsWith('./kit/') && parent && parent.filename && parent.filename.includes(path.join('apps', 'drive_temps'))) {
        return loadModule.call(this, path.join(__dirname, '../runtime', request.slice(6)), parent, isMain);
    }
    return loadModule.call(this, request, parent, isMain);
};
const { Temperatures, SENSORS, decode } = require('../../apps/drive_temps/temperature');
const spec = require('../../apps/drive_temps/app.json');

const defaults = Object.fromEntries(spec.settings.map(entry => [entry.key, entry.default]));
assert.strictEqual(SENSORS.find(sensor => sensor.id === 'gearbox').label[0], 'GEARBOX');
const readings = new Temperatures();
const get = key => defaults[key];
assert.strictEqual(decode(255), null);
assert.strictEqual(decode(128), 80);
assert.strictEqual(decode({ value: 120 }), 72);
readings.engine({ temperatureEngineOilDrive: 127, temperatureEngineDrive: 128 }, 100);
readings.gearboxSignal({ valueTemperatureTransmissionOil: 48 }, 100);
assert.deepStrictEqual(readings.visible({ get }, 101).map(v => v.sensor.id), ['oil']);
readings.gearboxSignal({ valueTemperatureTransmissionOil: 88 }, 200);
readings.engine({ temperatureEngineOilDrive: 128, temperatureEngineDrive: 125 }, 200);
assert.deepStrictEqual(readings.visible({ get }, 201).map(v => v.sensor.id), ['gearbox']);
assert.strictEqual(readings.get('gearbox', 201), 40);
assert.strictEqual(readings.get('gearbox', 25300), null);
readings.reset();
readings.engine({ temperatureEngineOilDrive: 125 }, 300);
assert.strictEqual(readings.visible({ get }, 301)[0].value, 77, 'a new drive resets warm-up');

async function backgroundTest() {
    const subscriptions = new Map(), layers = [], changes = [], frames = [], dropped = [], pulses = [];
    const settings = { values: { ...defaults, look: 'numbers' }, get(key) { return this.values[key]; },
        onChange(fn) { this.changed = fn; }, set(key, value) { this.values[key] = value; this.changed(key); } };
    let entry, now = 10000, timer, closed = 0;
    const egsReads = [];
    class Renderer extends EventEmitter {
        constructor() { super(); this.targets = 'hud:800x480,panel:1920x720'; }
        connect() { this.emit('ready'); }
        image(opts) { layers.push(opts); return layers.length; }
        set(ref, target) { changes.push({ ref, target }); }
        pixels(ref, _crop, rgba) { frames.push({ ref, rgba }); return true; }
        close() { closed++; }
        drop(ref) { dropped.push(ref); }
        pulse(ref) { pulses.push(ref); }
    }
    const deps = {
        './kit/mgu': { run: app => { entry = app; } },
        './kit/watch-retry': { watchRetry(_signals, iface, _instance, handlers) {
            subscriptions.set(iface.split('.').pop(), Object.values(handlers)[0]);
            return { stop() {}, refresh() {} };
        } },
        './kit/readonly-diag': { ReadOnlyDiag: class {
            constructor() { this.ready = true; }
            async init() { return this; }
            async read(ecu, did) { egsReads.push([ecu, did]); return [0x62, 0x60, 0, 96]; }
            wake() {}
            cancel() {}
        } },
        './kit/fade-render': { withFade: Client => Client },
        './cluster_render_client': { ClusterRender: Renderer },
    };
    const main = require.resolve('../../apps/drive_temps/main');
    vm.runInNewContext(fs.readFileSync(main, 'utf8'), {
        Buffer, Date: { now: () => now },
        setInterval: fn => { timer = fn; return {}; }, clearInterval: () => {},
        require: name => deps[name] || (name.startsWith('./kit/') ?
            require('../runtime/' + name.slice(6)) : require('../../apps/drive_temps/' + name.slice(2))),
    });
    const app = new EventEmitter();
    const service = entry.background({ app, settings, signals: {} });
    subscriptions.get('CDS')({ temperatureEngineOilDrive: 112 });
    assert.strictEqual(frames.length, 0, 'no parked overlay');
    subscriptions.get('VehicleCondition')({ statusConditionVehicle: 'FAHREN' });
    subscriptions.get('CDS')({ temperatureEngineOilDrive: 112, temperatureEngineDrive: 120 });
    assert.strictEqual(layers[0].target, 'hud');
    const { rgba } = frames[0];
    assert.ok(rgba.some((v, i) => i % 4 === 0 && v === 104 && rgba[i + 1] === 202 && rgba[i + 2] === 255 && rgba[i + 3] === 255),
        'live readings produce opaque blue digits');
    settings.set('look', 'arc');
    const arc = frames[frames.length - 1].rgba, inks = [[90, 170, 240], [68, 102, 200], [238, 67, 82]];
    for (const [r, g, b] of inks) assert.ok(arc.some((v, i) => i % 4 === 0 && v === r && arc[i + 1] === g && arc[i + 2] === b && arc[i + 3] === 255),
        'the arc carries the three M colours');
    assert.strictEqual(arc.length, rgba.length, 'the arc takes the same place');
    settings.set('look', 'numbers');
    const count = frames.length;
    settings.set('hudX', 10);
    assert.strictEqual(changes[0].target.x, layers[0].x + 10);
    assert.strictEqual(frames.length, count, 'movement does not resend the texture');
    now += 6000;
    timer();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepStrictEqual(egsReads.map(item => item.join(':')), ['24:24576']);
    assert.strictEqual(service.snapshot().readings[2], 56, 'EGS reports a live gearbox temperature in Celsius');
    settings.set('cluster', true);
    const panel = layers.find(layer => layer.target === 'panel');
    assert.strictEqual(panel.iw, 584, 'the cluster overlay does not require a Waze map');
    const previous = layers.length;
    settings.set('hudLayout', 'vertical');
    const vertical = layers[layers.length - 1];
    assert.strictEqual(layers.length, previous + 1);
    assert.deepStrictEqual([vertical.target, vertical.iw, vertical.ih], ['hud', 208, 336]);
    assert.deepStrictEqual([vertical.x + vertical.w / 2, vertical.y + vertical.h / 2], [410, 180]);
    assert.deepStrictEqual(dropped, [1], 'only the HUD layer is recreated when its layout changes');
    const stacked = frames[frames.length - 1].rgba;
    for (let row = 0; row < 3; row++) {
        const band = stacked.subarray(row * 112 * vertical.iw * 4, (row + 1) * 112 * vertical.iw * 4);
        assert.ok(band.some((v, i) => i % 4 === 0 && v === 104 && band[i + 1] === 202 && band[i + 2] === 255 && band[i + 3] === 255),
            'each vertical row has its own blue reading');
    }
    // warm: gone; too hot: back in red, only the reading concerned, with a pulse; gone again 5 degrees under the limit
    const red = bytes => bytes.some((v, i) => i % 4 === 0 && v === 255 && bytes[i + 1] === 59 && bytes[i + 2] === 48 && bytes[i + 3] === 255);
    const engine = (oil, coolant) => { now += 1000; subscriptions.get('CDS')({ temperatureEngineOilDrive: oil + 48, temperatureEngineDrive: coolant + 48 }); };
    settings.set('gearbox', false);
    settings.set('cluster', false);
    const closes = closed;
    engine(95, 100);
    assert.ok(closed > closes && !service.snapshot().hot, 'nothing shown when warm');
    // the cluster may keep them once warm while the HUD hides them
    settings.set('cluster', true);
    settings.set('clusterMode', 'always');
    const kept = layers.length, sent = frames.length;
    engine(96, 100);
    assert.deepStrictEqual(layers.slice(-1).map(layer => layer.target), ['panel']);
    assert.ok(frames.length > sent && frames.slice(sent).every(frame => layers[frame.ref - 1].target === 'panel'), 'only the cluster');
    engine(141, 100);
    assert.strictEqual(layers[layers.length - 1].target, 'hud', 'too hot: on the HUD again');
    assert.ok(kept <= layers.length);
    settings.set('cluster', false);
    engine(95, 100);
    pulses.length = 0;
    engine(139, 100);
    const quiet = frames.length;
    assert.strictEqual(service.snapshot().live, 0);
    engine(141, 100);
    assert.ok(frames.length > quiet && red(frames[frames.length - 1].rgba) && service.snapshot().live === 1 && service.snapshot().hot);
    assert.strictEqual(pulses.length, 1);
    engine(137, 100);
    assert.strictEqual(service.snapshot().live, 1, 'stays until it has cooled');
    assert.strictEqual(pulses.length, 1, 'one pulse per alert');
    engine(135, 100);
    assert.strictEqual(service.snapshot().live, 0);
    engine(120, 116);
    assert.strictEqual(service.snapshot().live, 1);
    settings.set('hotAlert', false);
    assert.strictEqual(service.snapshot().live, 0);
    settings.set('hotAlert', true);
    settings.set('gearbox', true);
    await new Promise(resolve => setImmediate(resolve));
    const polls = egsReads.length;
    now += 30000; timer(); await new Promise(resolve => setImmediate(resolve));
    subscriptions.get('BasicDataSet');
    assert.ok(egsReads.length > polls, 'the gearbox is still read while the alert is on');
    subscriptions.get('VehicleCondition')({ statusConditionVehicle: 'WOHNEN' });
    assert.ok(closed > 0);
    app.emit('shutdown');
}

backgroundTest().then(() => console.log('Drive Temps: readings, warm-up, blue text, movement, and read-only EGS pass'))
    .catch(error => { console.error(error); process.exitCode = 1; });
