'use strict';

// the app's own modules require the kit as ./kit/... (where the build puts it): point those at the runtime here
const Module = require('module'), kitPath = require('path'), loadModule = Module._load;
Module._load = function (request, parent, isMain) {
    return loadModule.call(this, request.startsWith('./kit/') ? kitPath.join(__dirname, '../runtime', request.slice(6)) : request, parent, isMain);
};

const assert = require('assert');
const EventEmitter = require('events');
const { ScaledCanvas } = require('../runtime/canvas');
const { conditionOf } = require('../runtime/car');
const { HudState, indicator, decodeWaypoints, routeLabel, ETA_MS, INDICATOR_MS } = require('../../apps/hud_romania/hud-state');
const { startService } = require('../../apps/hud_romania/service');

const trip = {
    estimatedArrivalTime: { time: { hour: 18, minute: 42 } },
    formattedDistance: { rawDistance: 19320, distance: '12.0', unit: 'MILE_US' },
    travelTime: 1440,
    isCheckeredFlag: true,
};
const settings = { indicators: true, eta: true, position: 'low', brightness: 'normal' };
const cfg = { get: (key) => settings[key], onChange: (fn) => { cfg.changed = fn; } };
const waypoints = { value: { waypoints: [{ travelTime: 120 }, trip] } };
const route = decodeWaypoints(waypoints);
assert.strictEqual(routeLabel(route), 'Arrival 18:42 · 24 min · 19 km');
assert.strictEqual(decodeWaypoints([{ travelTime: 0, formattedDistance: { rawDistance: 0 }, estimatedArrivalTime: trip.estimatedArrivalTime }]), null);
assert.strictEqual(decodeWaypoints([{ travelTime: 4294967295, estimatedArrivalTime: { time: { hour: 24, minute: 1 } } }]), null);
assert.strictEqual(routeLabel(decodeWaypoints([{ travelTime: 10, formattedDistance: { distance: '1,4', unit: 'KM' } }])), '1 min · 1.4 km');
assert.strictEqual(routeLabel(route, true), 'Sosire 18:42 · 24 min · 19 km');
assert.strictEqual(indicator({ controlIndicateDirection: 'TIPP_BLINKEN_LINKS_EIN' }), 'left');
assert.strictEqual(indicator({ value: { activeFunctionIndicateDirection: '8' } }), 'right');
assert.strictEqual(indicator({ controlIndicateDirection: 1, activeFunctionIndicateDirection: 'WARNBLINKEN_MANUELL' }), 'both');
assert.strictEqual(indicator({ activeFunctionIndicateDirection: 'CRASH_BLINKEN' }), null);
assert.strictEqual(indicator({ controlIndicateDirection: 0 }), 'off');

const state = new HudState();
state.setFlag('projectedGuidanceActive', true);
state.setFlag('projectedGuidanceMetadataAvailable', true);
state.setWaypoints(waypoints, 1);
assert.strictEqual(state.view(2, cfg).eta, '');
state.setReady(true);
assert.strictEqual(state.view(2, cfg).eta, 'Arrival 18:42 · 24 min · 19 km');
assert.strictEqual(state.view(0, cfg).eta, '');
assert.strictEqual(state.view(1 + ETA_MS, cfg).eta, '');
state.setFlag('projectedGuidanceMetadataAvailable', false);
assert.strictEqual(state.view(2, cfg).eta, '', 'a falling metadata flag invalidates the last sample');
state.setProvider('NONE');
state.setWaypoints(waypoints, 3);
assert.strictEqual(state.view(3, cfg).eta, '', 'active alone must not show old estimates');
state.setWaypoints([{ formattedDistance: { rawDistance: 0 }, travelTime: 0 }], 4);
assert.strictEqual(state.etaStatus(4), 'CarPlay sent no ETA values');
state.setWaypoints(waypoints, 5);
state.setFlag('projectedGuidanceMetadataAvailable', true);
assert.strictEqual(state.view(5, cfg).eta, '', 'old waypoints must not reappear when the source returns');
state.setFlag('projectedGuidanceMetadataAvailable', false);
const projected = new HudState();
projected.setReady(true);
projected.setWaypoints({ waypoints: { value: [{ value: trip }] } }, 10);
assert.strictEqual(projected.etaStatus(10), 'CarPlay route source unconfirmed');
projected.setProvider({ guidingProvider: { name: 'CAR_PLAY' } });
assert.strictEqual(projected.view(10, cfg).eta, '');
projected.setWaypoints(waypoints, 10);
assert.strictEqual(projected.view(10, cfg).eta, routeLabel(route));
assert.strictEqual(projected.etaStatus(10 + ETA_MS), 'Route data expired');
projected.setProvider({ guidingProvider: 'ANDROID_AUTO' });
assert.strictEqual(projected.view(10, cfg).eta, '');
projected.setWaypoints([], 12);
assert.strictEqual(projected.etaStatus(12), 'CarPlay sent an empty destination list');
state.setIndicator({ controlIndicateDirection: 3 }, 30);
assert.deepStrictEqual(state.view(30, cfg), { direction: 'left', phase: 130, leaving: null, eta: '', arrival: null });
assert.strictEqual(state.view(430, cfg).phase, 530, 'drawn ahead by the time the picture takes to the windscreen');
settings.indicatorShift = 50;
assert.strictEqual(state.view(430, cfg).phase, 480, 'the arrows 50 ms later');
delete settings.indicatorShift;
// a dynamic signal: it fills, stays, goes out; the picture changes only while it moves
const { fill, pulse } = require('../runtime/indicators');
assert.deepStrictEqual([fill(0).part, fill(100).part, fill(300).part, fill(300).light, fill(600).light], [0, 0.5, 1, 1, 0]);
assert.ok(pulse(165) === 1 && Math.abs(pulse(495) - 0.35) < 1e-9 && Math.abs(pulse(0) - pulse(330)) < 1e-9, 'the hazards are brightest in the middle of the lit half');
assert.deepStrictEqual([30, 200, 500].map(at => state.nextUpdate(at, state.view(at, cfg))), [40, 40, 60]);
assert.strictEqual(state.view(30 + INDICATOR_MS, cfg).direction, 'off');
assert.strictEqual(state.view(30 + INDICATOR_MS, cfg).leaving, null, 'a signal that got lost does not slide off');
state.setIndicator({ controlIndicateDirection: 0 }, 1000);
const going = state.view(1180, cfg);
assert.deepStrictEqual([going.direction, going.leaving, state.nextUpdate(1180, going)], ['off', { direction: 'left', part: 0.5 }, 40]);
assert.strictEqual(state.view(1400, cfg).leaving, null);

const clients = [], watches = new Map();
class Renderer extends EventEmitter {
    constructor() { super(); this.frames = []; this.specs = []; this.changes = []; this.dropped = []; clients.push(this); }
    connect() {}
    image(spec) { this.specs.push(spec); return this.specs.length; }
    pixels(ref, rects, bytes) { this.frames.push({ ref, rects, bytes }); return true; }
    set(ref, changes) { this.changes.push({ ref, ...changes }); }
    drop(ref) { this.dropped.push(ref); }
    close() { this.closed = true; }
}
let clock = 1000;
const service = startService({
    signals: { watch: (iface, instance, cb) => { watches.set(iface.split('.').pop(), cb); return Promise.resolve({ shutdown: () => Promise.resolve() }); } },
    settings: cfg, log: { warn: (msg) => { throw new Error(msg); } }, app: new EventEmitter(),
}, { ScaledCanvas, conditionOf, makeClient: () => new Renderer(), now: () => clock });
try {
    watches.get('Light').StatusFunctionsIndicators({ controlIndicateDirection: 8 });
    assert.strictEqual(clients.length, 0, 'no layer before the vehicle reports drive-ready');
    watches.get('VehicleCondition').VehicleCondition({ statusConditionVehicle: 'FAHREN' });
    const cr = clients[0];
    cr.emit('ready');
    assert.strictEqual(cr.specs.length, 2, 'the hazards have no streaks');
    const spec = cr.specs[0];
    assert.strictEqual(spec.target, 'hud');
    assert.strictEqual(spec.klass, 'alert', 'the HUD layers draw in the top class, over a theme on the HUD');
    assert.strictEqual(spec.yield, 1);
    assert.strictEqual(spec.iw, spec.w * 2);
    assert.strictEqual(spec.ih, spec.h * 2);
    assert.strictEqual(cr.frames[0].bytes.length, spec.iw * spec.ih * 4);
    for (const frame of cr.frames) {
        const at = (30 * spec.iw + 40) * 4;
        assert.ok(frame.bytes[at] > 200 && frame.bytes[at + 1] < 80 && frame.bytes[at + 3] > 60, 'the hazards are red, both sides');
    }
    watches.get('CarPlayManager').projectedGuidanceActive({ projectedGuidanceActive: true });
    watches.get('CarPlayManager').projectedGuidanceMetadataAvailable(true);
    watches.get('ProjectedModeGuiding').waypoints(waypoints);
    assert.ok(service.view().eta.indexOf('18:42') !== -1, 'ETA can appear without opening the app');
    const before = cr.frames.length;
    cr.emit('disconnected');
    clock += 695;           // a beat later: the hazards at their brightest
    cfg.changed();
    assert.strictEqual(cr.frames.length, before, 'no writes until the renderer is ready again');
    cr.emit('ready');
    assert.strictEqual(cr.frames.length, before + 3);
    assert.ok(cr.frames.filter((f) => f.ref < 3).slice(-2).every((f) => f.bytes[(30 * spec.iw + 40) * 4 + 3] === 255), 'both arrows swell together');
    assert.strictEqual(cr.specs.length, 3, 'the client restores layers after reconnecting');
    settings.indicatorX = 40;
    settings.indicatorY = 166;
    settings.indicatorGap = 202;
    cfg.changed();
    assert.deepStrictEqual(cr.changes, [{ ref: 1, x: 319, y: 151 }, { ref: 2, x: 521, y: 151 }]);
    settings.position = 'high';
    cfg.changed();
    assert.deepStrictEqual(cr.changes[2], { ref: 3, x: 195, y: 122 });
    // a turn: green, filled from the tail; in XtraBoost with streaks behind it
    clock += 10;
    watches.get('Light').StatusFunctionsIndicators({ controlIndicateDirection: 4 });
    const ink = () => { const { bytes } = cr.frames.filter(f => f.ref === 2).slice(-1)[0]; let n = 0; for (let i = 0; i < bytes.length; i += 4) if (bytes[i + 1] === 255 && bytes[i + 3] === 255) n++; return n; };
    clock += 535; cfg.changed();           // the next lamp comes on
    const some = ink();
    clock += 200; cfg.changed();
    assert.ok(some > 50 && ink() > some * 1.5, 'the arrow fills: ' + [some, ink()]);
    assert.strictEqual(cr.specs.length, 3);
    cfg.boost = () => true;
    cfg.changed();
    const tail = cr.specs[3], arrow = cr.changes.filter(change => change.ref === 2).slice(-1)[0];
    assert.ok(tail && tail.x + tail.w <= arrow.x + 6 && tail.x > 400, 'streaks run off its tail');
    settings.turnStreaks = false; cfg.changed();
    assert.ok(cr.dropped.includes(4));
    // every Sport mode has them too, the calm ones do not
    settings.turnStreaks = true; cfg.boost = () => false; cfg.group = () => 'comfort'; cfg.changed();
    assert.strictEqual(cr.specs.length, 4);
    cfg.group = () => 'sport'; cfg.changed();
    assert.strictEqual(cr.specs.length, 5);
    delete cfg.boost; delete cfg.group; cfg.changed();
    // cancelled: the arrow slides off, one picture moved and faded
    const pictures = cr.frames.length;
    watches.get('Light').StatusFunctionsIndicators({ controlIndicateDirection: 0 });
    const slide = cr.specs.length, begin = cr.specs[slide - 1].x;
    clock += 180; cfg.changed();
    const moves = cr.changes.filter(change => change.ref === slide);
    assert.ok(moves.some(change => change.x > begin + 5) && moves[moves.length - 1].opacity === 0.5 && cr.frames.length === pictures + 1);
    clock += 200; cfg.changed();
    assert.ok(cr.dropped.includes(slide));
    // the last metres of a CarPlay route: a waving flag in place of the times
    trip.formattedDistance.rawDistance = 320;
    watches.get('ProjectedModeGuiding').waypoints(waypoints);
    assert.strictEqual(service.view().arrival, 320);
    trip.formattedDistance.rawDistance = 19320;
    cr.dropped.length = 0;
    clock += INDICATOR_MS;
    watches.get('CarPlayManager').projectedGuidanceActive(false);
    assert.strictEqual(service.view().eta, '');
    assert.deepStrictEqual(cr.dropped.slice().sort(), [3]);
    assert.strictEqual(cr.closed, true);
    watches.get('VehicleCondition').VehicleCondition({ statusConditionVehicle: 5 });
    watches.get('ProjectedModeGuiding').waypoints(waypoints);
    assert.strictEqual(clients.length, 1, 'parked and stale route data cannot reopen the HUD');
} finally { service.stop(); }
console.log('HUD România: CarPlay ETA, semnalizări, fundal și renderer verificate');

const { wireMenu } = require('../../apps/hud_romania/menu');
const { menuLanguage } = require('../runtime/menu-language');
const appSpec = require('../../apps/hud_romania/app.json');
const actions = {}, shown = {};
const config = { indicators: true, eta: true, indicatorX: 20, indicatorY: 286, indicatorGap: 362, position: 'low', brightness: 'normal' };
const options = { get: key => config[key], set(key, value) { config[key] = value; this.render(); }, onChange(fn) { this.render = fn; } };
const menuApp = new EventEmitter();
let page = 'MAIN', onVisible;
const ui = { comp() { return null; }, cells() {}, isVisible: name => page === name,
    onVisible(fn) { onVisible = fn; }, onClick(id, fn) { actions[id] = fn; } };
function open(name) {
    const previous = page;
    page = name;
    onVisible(previous, false);
    onVisible(name, true);
}
for (const method of ['checked', 'text', 'enabled', 'selected']) ui[method] = (id, value) => { shown[id] = value; };
try {
    const language = menuLanguage({ ui, settings: options, spec: appSpec });
    wireMenu({ app: menuApp, ui, settings: options, language });
    assert.strictEqual(shown.HR_POSITION, undefined);
    assert.strictEqual(shown.HR_ETA_STATUS, undefined);
    open('HUD_IND');
    assert.ok(shown.HR_POSITION.includes('X 20'));
    assert.strictEqual(shown.HR_ETA_STATUS, undefined);
    actions.HR_RIGHT(); actions.HR_RIGHT(); actions.HR_UP(); actions.HR_NARROW();
    assert.deepStrictEqual([config.indicatorX, config.indicatorY, config.indicatorGap], [40, 276, 352]);
    actions.HR_RESET();
    assert.deepStrictEqual([config.indicatorX, config.indicatorY, config.indicatorGap], [0, 286, 362]);
    actions.HR_IND(); actions.HR_RIGHT();
    assert.strictEqual(config.indicatorX, 0);
    assert.strictEqual(shown.HR_RIGHT, false);
    open('MAIN');
    actions.APP_LANGUAGE({ row: 1 });
    assert.strictEqual(shown.HR_OPEN_ETA, 'ETA CarPlay nativ');
    open('HUD_IND');
    assert.match(shown.HR_POSITION, /^Pozitie/);
    assert.strictEqual(shown.HUD_IND_TITLE, 'Semnalizari');
    open('HUD_ETA');
    assert.match(shown.HR_ETA_SOURCE, /Waze ETA iOS/);
    actions.HR_ETA();
    assert.strictEqual(shown.HR_ETA_STATUS, 'Estimare dezactivata');
    open('MAIN');
    actions.APP_LANGUAGE({ row: 0 });
    open('HUD_IND');
    assert.match(shown.HR_POSITION, /^Position/);
} finally { menuApp.emit('shutdown'); }

// the HUD renderer row: why the HUD shows nothing (nothing to draw, another app's scene on the slot, under an exclusive layer)
{
    const { rendererText } = require('../../apps/hud_romania/menu');
    const t = en => en;
    const out = (extra) => ({ out: Object.assign({ client: {}, ready: true, target: null, layerState: () => ({ state: 'shown', reason: '' }) }, extra) });
    assert.strictEqual(rendererText({ out: { client: null } }, t), 'HUD: nothing to show (start a demo)');
    assert.strictEqual(rendererText(out({ ready: false }), t), 'HUD: connecting to the renderer');
    assert.strictEqual(rendererText(out({ target: { state: 'waiting', holder: 'foreign', reason: '' } }), t), 'HUD: taken by another app · waiting');
    assert.strictEqual(rendererText(out({ layerState: () => ({ state: 'suspended', reason: '' }) }), t), 'HUD: hidden under another app');
    assert.strictEqual(rendererText(out({ target: { state: 'shown', holder: '', reason: '' } }), t), 'HUD: shown');
    console.log('HUD renderer row: nothing to show, taken by another app, hidden and shown verified');
}
