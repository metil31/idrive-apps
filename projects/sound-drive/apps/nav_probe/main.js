'use strict';

/**
 * Navigation data test: which guidance the phone's navigation app gives the car. It only reads. It listens to BMW's own
 * guidance services and CarPlay's route state, asks for the list of turns while a route runs, and keeps how the data is laid out in its log, shown as QR codes. Meant to be removed after one drive.
 */
const path = require('path');
const mgu = require('./kit/mgu');
const { Canvas } = require('./kit/canvas');
const { menuLanguage } = require('./kit/menu-language');
const { Recorder } = require('./recorder');
const Q = require('./qrlog'), qr = require('./qr');

const NAV = 'de.bmw.infotainment.navigation.';
const EVENTS = NAV + 'guiding.GuidanceEventList';
const SOURCES = [
    ['Guidance', NAV + 'guiding.Guidance', 'Main_Instance', ['guidanceState', 'guidingProvider', 'currentLaneGuiding']],
    ['ProjectedModeGuiding', NAV + 'projectedmodeguiding.ProjectedModeGuiding', 'Main_Instance', ['currentLaneGuiding', 'waypoints']],
    ['CarPlayManager', 'de.bmw.infotainment.a4a.carplay.CarPlayManager', 'CarPlayManagerInst1', ['projectedGuidanceActive', 'projectedGuidanceMetadataAvailable']],
];
const ASK_MS = 2000, RETRY_MS = 30000;
const APP_ID = 'nav_probe';
// The turns ahead, from the car's position on. A question to the service, it changes nothing. The request is the one
// Redline (cauliflowermossgrape/idrive7-apps, MIT) showed to work with CarPlay on a G21.
const QUERY = { viewConfigs: [{
    viewport: { startPoint: { anchorPoint: { standardReferencePoint: 'CCP' }, offsets: [] }, maxElementCount: 3, endPoints: [],
        includedTypes: ['INCLUDE_ACTIVE_MANEUVERS', 'INCLUDE_LANE_GUIDINGS', 'INCLUDE_ALONG_MAIN_ROAD', 'INCLUDE_DESTINATIONS'] },
    options: [], minimumUpdateIntervalMs: 1000, segmentItemRasterLength: 100,
}] };

function plain(field, value) {
    if (value && typeof value === 'object') return field in value ? value[field] : value.value;
    return value;
}

function background(ctx) {
    const { app, signals, log } = ctx;
    const recorder = new Recorder(log), flags = {}, errors = [], watches = [];
    let stopped = false, proxy = null, asking = false, notBefore = 0;
    for (const [short, iface, instance, fields] of SOURCES) {
        const handlers = {};
        fields.forEach(field => { handlers[field] = value => {
            if (stopped) return;
            flags[field] = plain(field, value);
            recorder.value(short + '.' + field, value);
        }; });
        const attempt = left => signals.watch(iface, instance, handlers, log).then(sub => {
            if (stopped) sub.shutdown();
            else if (!sub.error) watches.push(sub);
            else if (left > 0) setTimeout(() => { if (!stopped) attempt(left - 1); }, 8000);
            else { errors.push(short); recorder.line('error ' + short + ': ' + sub.error); }
        }).catch(error => { errors.push(short); recorder.line('error ' + short + ': ' + error); });
        attempt(3);
    }
    const guiding = () => flags.projectedGuidanceActive === true || ![undefined, null, 0, 'NONE'].includes(flags.guidingProvider);
    async function ask() {
        if (stopped || asking || !guiding() || Date.now() < notBefore) return;
        asking = true;
        try {
            if (!proxy) proxy = await signals.proxy(EVENTS, 'Main_Instance');
            const reply = await signals.call(proxy, 'queryContent', QUERY, 1500);
            if (!stopped) recorder.value('GuidanceEventList.queryContent', reply);
        } catch (error) {
            recorder.value('GuidanceEventList.error', String(error).slice(0, 160).toUpperCase().replace(/[^A-Z0-9_]+/g, '_').slice(0, 40));
            notBefore = Date.now() + RETRY_MS;
        } finally { asking = false; }
    }
    const timer = setInterval(ask, ASK_MS);
    app.on('shutdown', () => {
        stopped = true;
        clearInterval(timer);
        watches.forEach(sub => sub.shutdown());
        if (proxy && proxy.shutdown) proxy.shutdown();
    });
    return { recorder, flags, errors, guiding, ask, sources: SOURCES.length };
}

function start(ctx) {
    const { ui, app, background: service } = ctx;
    const language = menuLanguage(ctx), { t } = language;
    const shown = new Map();
    const show = (id, value) => { if (shown.get(id) !== value) { shown.set(id, value); ui.text(id, value); } };
    const yes = value => value === undefined ? '—' : value ? t('yes', 'da') : t('no', 'nu');
    function render() {
        if (!ui.isVisible('MAIN') || !service) return;
        if (language.render()) shown.clear();
        const { recorder, flags, errors, sources } = service;
        const list = Array.from(recorder.fields).filter(([name]) => !/^CarPlayManager/.test(name));
        const messages = list.reduce((sum, [, field]) => sum + field.count, 0);
        const turns = list.filter(([name, field]) => /queryContent/.test(name) && field.distance);
        show('NP_ACTIVE', t('Phone route active: ', 'Traseu activ pe telefon: ') + yes(flags.projectedGuidanceActive));
        show('NP_META', t('The app sends directions: ', 'Aplicatia trimite indicatii: ') + yes(flags.projectedGuidanceMetadataAvailable));
        show('NP_FOUND', t('Guidance services answering: ', 'Servicii de ghidaj care raspund: ') + (sources - errors.length) + '/' + sources +
            (errors.length ? t(', failed: ', ', cu eroare: ') + errors.join(', ') : ''));
        show('NP_COUNT', t('Messages received: ', 'Mesaje primite: ') + messages);
        show('NP_TURN', t('Next turn: ', 'Urmatorul viraj: ') + (turns.length ? turns[turns.length - 1][1].distance : '—'));
    }
    ui.onClick('NP_QR_SHOW', () => ui.open('NP_QR'));
    let timer;
    const visible = open => {
        clearInterval(timer);
        if (open) { shown.clear(); render(); timer = setInterval(render, 1000); }
    };
    ui.onVisible((name, open) => { if (name === 'MAIN') visible(open); if (name === 'NP_QR') codes(open); });
    app.on('shutdown', () => visible(false));

    const file = path.join(ctx.dataDir || '.', APP_ID + '.log');
    const state = { size: 'medium', page: 0, list: null };
    const sizeLabel = () => t(Q.SIZES[state.size].label, { large: 'Mare', medium: 'Medie', small: 'Mica' }[state.size]);
    function draw() {
        if (!state.list || !ui.isVisible('NP_QR')) return;
        const canvas = new Canvas(1600, 520), code = qr.encode(state.list[state.page], { version: Q.SIZES[state.size].version, ecl: 'L' });
        Q.drawCode(canvas, code, { page: state.page + 1, pages: state.list.length, size: sizeLabel(), t });
        ui.image('NP_QR_GFX', canvas);
        ui.text('NP_QR_TITLE', t('Code ', 'Cod ') + (state.page + 1) + t(' of ', ' din ') + state.list.length);
        ui.text('NP_QR_SIZE', t('Size: ', 'Marime: ') + sizeLabel());
        ui.enabled('NP_QR_PREV', state.page > 0);
        ui.enabled('NP_QR_NEXT', state.page < state.list.length - 1);
    }
    function codes(open) {
        if (!open) { state.list = null; return; }
        language.render('NP_QR');
        state.list = Q.pages(Q.logText(file), state.size, APP_ID + ' ' + ((ctx.spec && ctx.spec.version) || ''));
        state.page = 0;
        draw();
    }
    ui.onClick('NP_QR_PREV', () => { if (state.list && state.page > 0) { state.page--; draw(); } });
    ui.onClick('NP_QR_NEXT', () => { if (state.list && state.page < state.list.length - 1) { state.page++; draw(); } });
    ui.onClick('NP_QR_SIZE', () => { state.size = Q.ORDER[(Q.ORDER.indexOf(state.size) + 1) % Q.ORDER.length]; codes(true); });
    visible(ui.isVisible('MAIN'));
}

mgu.run({ background, start });
