'use strict';

/**
 * Navigation data test: which guidance the phone's navigation app gives the car. It only reads. It listens to BMW's own
 * guidance services, the ones the build found in this car's interface catalog (kit/discovered.json), and to CarPlay's
 * route state, and keeps how the data is laid out in its log, shown as QR codes. Meant to be removed after one drive.
 */
const path = require('path');
const mgu = require('./kit/mgu');
const { Canvas } = require('./kit/canvas');
const { menuLanguage } = require('./kit/menu-language');
const { Recorder } = require('./recorder');
const Q = require('./qrlog'), qr = require('./qr');

const CARPLAY = 'de.bmw.infotainment.a4a.carplay.CarPlayManager';
const APP_ID = 'nav_probe';

function found() { try { return require('./kit/discovered.json'); } catch (error) { return { interfaces: {}, names: [] }; } }

function background(ctx) {
    const { app, signals, log } = ctx;
    const recorder = new Recorder(log), catalog = found(), flags = {}, errors = [], watches = [];
    let stopped = false;
    const watch = (iface, instance, fields, handler) => {
        const handlers = {};
        fields.forEach(field => { handlers[field] = value => { if (!stopped) handler(field, value); }; });
        const attempt = left => signals.watch(iface, instance, handlers, log).then(sub => {
            if (stopped) { sub.shutdown(); return; }
            if (sub.error && left > 0) { setTimeout(() => { if (!stopped) attempt(left - 1); }, 8000); return; }
            if (sub.error) { errors.push(iface.split('.').pop()); recorder.line('error ' + iface + ': ' + sub.error); return; }
            watches.push(sub);
        }).catch(error => { errors.push(iface.split('.').pop()); recorder.line('error ' + iface + ': ' + error); });
        return attempt(3);
    };
    recorder.line('interfaces near guidance: ' + (catalog.names || []).join(' '));
    Object.keys(catalog.interfaces || {}).forEach(iface => {
        const { instances, fields, events, types } = catalog.interfaces[iface], short = iface.split('.').pop();
        recorder.line(short + ' instances ' + instances.join(',') + ' fields ' + fields.join(',') + ' events ' + events.join(','));
        if (types) recorder.line(short + ' types ' + types);
        const instance = instances.includes('Main_Instance') ? 'Main_Instance' : instances[0];
        if (instance) watch(iface, instance, fields.concat(events), (field, value) => recorder.value(short + '.' + field, value));
    });
    watch(CARPLAY, 'CarPlayManagerInst1', ['projectedGuidanceActive', 'projectedGuidanceMetadataAvailable'], (field, value) => {
        const inner = value && typeof value === 'object' ? (field in value ? value[field] : value.value) : value;
        flags[field] = inner === true || inner === 1 || inner === 'true';
        recorder.value('CarPlayManager.' + field, value);
    });
    app.on('shutdown', () => { stopped = true; watches.forEach(sub => sub.shutdown()); });
    return { recorder, flags, errors, interfaces: Object.keys(catalog.interfaces || {}) };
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
        const { recorder, flags, errors, interfaces } = service;
        const list = Array.from(recorder.fields).filter(([name]) => !/^CarPlayManager/.test(name));
        const messages = list.reduce((sum, [, field]) => sum + field.count, 0);
        const turns = list.filter(([name, field]) => /EventList/i.test(name) && field.distance);
        show('NP_ACTIVE', t('Phone route active: ', 'Traseu activ pe telefon: ') + yes(flags.projectedGuidanceActive));
        show('NP_META', t('The app sends directions: ', 'Aplicatia trimite indicatii: ') + yes(flags.projectedGuidanceMetadataAvailable));
        show('NP_FOUND', t('Guidance services in this car: ', 'Servicii de ghidaj in masina: ') + interfaces.length +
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
