'use strict';

// The navigation data test: nothing about places in the log, limits on it, and what the page tells.
const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module'), loadModule = Module._load;
const catalog = { interfaces: { 'de.bmw.infotainment.navigation.guiding.GuidanceEventList': { instances: ['Main_Instance'], fields: ['lists'], events: [] } }, names: ['navigation.guiding.LaneGuidance'] };
let entry;
Module._load = function (request, parent, isMain) {
    if (request === './kit/mgu') return { run: app => { entry = app; } };
    if (request === './kit/discovered.json') return catalog;
    return loadModule.call(this, request.startsWith('./kit/') ? path.join(__dirname, '../runtime', request.slice(6)) : request, parent, isMain);
};
const { Recorder, redact, distanceIn } = require('../../apps/nav_probe/recorder');
require('../../apps/nav_probe/main');

const event = { name: 'IC.RB.Main', events: [{ type: 2, value: { distance: '300', unit: 4, text: 'Strada Exemplului 5', direction: 5 } }], position: { latitude: 44.123, longitude: 25.9 } };
const text = JSON.stringify(redact(event));
assert.ok(!/Exemplului|44\.1|25\.9/.test(text), 'no road and no position');
assert.ok(/IC\.RB\.Main/.test(text) && /"distance":"300"/.test(text) && /"text":"T19"/.test(text) && /"direction":5/.test(text), text);
assert.strictEqual(distanceIn(event), '300');
assert.strictEqual(distanceIn({ distance: ' ' }), null);
let now = 0;
const lines = [], recorder = new Recorder({ info: line => lines.push(line) }, () => now);
for (let i = 0; i < 500; i++) { now += 3000; recorder.value('a', { n: i }); }
assert.strictEqual(lines.length, 40, 'a field that never stops leaves room for the others');
recorder.value('b', { list: Array(5).fill('X'.repeat(38)), more: Array(5).fill('Y'.repeat(38)) });
assert.ok(lines.length > 41 && lines.every(line => line.length <= 272));

async function page() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nav-')), file = path.join(dir, 'nav_probe.log');
    const log = { info: line => fs.appendFileSync(file, new Date().toISOString() + ' INFO ' + line + '\n'), warn() {} };
    const app = new EventEmitter(), hooks = {}, shown = {}, images = [], clicks = {};
    let visible;
    const signals = { watch: async (iface, instance, handlers) => { Object.assign(hooks, handlers); return { shutdown() {} }; } };
    const service = entry.background({ app, signals, log });
    await new Promise(setImmediate);
    hooks.projectedGuidanceActive({ projectedGuidanceActive: true });
    hooks.projectedGuidanceMetadataAvailable(true);
    hooks.lists([event]);
    let open = 'MAIN';
    const ui = { isVisible: name => name === open, text: (id, value) => { shown[id] = value; }, onClick: (id, fn) => { clicks[id] = fn; }, onVisible: fn => { visible = fn; },
        open: name => { open = name; visible(name, true); }, image: (id, canvas) => images.push(canvas), enabled() {}, selected() {}, comp: () => null };
    const spec = require('../../apps/nav_probe/app.json');
    entry.start({ ui, app, spec, dataDir: dir, background: service, settings: { get: () => 'ro', set() {}, onChange() {} } });
    assert.deepStrictEqual([shown.NP_ACTIVE, shown.NP_META, shown.NP_TURN], ['Traseu activ pe telefon: da', 'Aplicatia trimite indicatii: da', 'Urmatorul viraj: 300']);
    clicks.NP_QR_SHOW();
    assert.strictEqual(images.length, 1);
    if (process.argv[2]) fs.writeFileSync(process.argv[2], images[0].png());
    app.emit('shutdown');
    fs.rmSync(dir, { recursive: true });
    console.log('Navigation data test: private, bounded and readable');
}
page().catch(error => { console.error(error); process.exitCode = 1; });
