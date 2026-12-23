'use strict';

const AXES = {
    indicatorX: { base: 0, min: -100, max: 100 },
    indicatorY: { base: 286, min: 126, max: 366 },
    indicatorGap: { base: 362, min: 122, max: 482 },
};
const MOVES = { LEFT: ['indicatorX', -10], RIGHT: ['indicatorX', 10], UP: ['indicatorY', -10],
    DOWN: ['indicatorY', 10], NARROW: ['indicatorGap', -10], WIDEN: ['indicatorGap', 10] };
const CHOICES = { HR_ETA_POSITION: ['position', ['high', 'middle', 'low']], HR_BRIGHTNESS: ['brightness', ['dim', 'normal']] };
const LABELS = { left: ['Left', 'Stanga'], right: ['Right', 'Dreapta'], both: ['Hazards', 'Avarii'], off: ['Indicators inactive', 'Semnalizari inactive'] };

/** The HUD renderer row: connected, and what the renderer says of our layers when they aren't seen
 * (under another app's exclusive layer, or waiting for a scene another app put on the HUD). */
const SHIFTS = [-150, -100, -50, 0, 50, 100, 150];
const BEATS = { lamp: ['lamp', 'lampa'], cds: ['lamp (CDS)', 'lampa (CDS)'], repeat: ['signal', 'semnal'] };

/** Where the arrows take the beat of the lamps from, and how long a flash lasts. */
function beatText(service, t) {
    const { source, period } = service && service.state ? service.state.beat : {};
    return BEATS[source] ? ' · ' + Math.round(period) + ' ms, ' + t(...BEATS[source]) : '';
}

function rendererText(s, t) {
    if (!s) return t('Waiting for HUD', 'HUD in asteptare');
    if (!s.out.client) return t('HUD: nothing to show (start a demo)', 'HUD: nimic de afisat (porneste un demo)');
    if (!s.out.ready) return t('HUD: connecting to the renderer', 'HUD: conectare la renderer');
    const slot = s.out.target;
    if (slot && slot.holder === 'foreign' && slot.state !== 'shown') {
        return t('HUD: taken by another app', 'HUD: ocupat de alta aplicatie') + ' · ' + slot.state + (slot.reason ? ' · ' + slot.reason : '');
    }
    if (slot && slot.state !== 'shown' && slot.state !== 'lingering') {
        return t('HUD: ', 'HUD: ') + slot.state + (slot.holder ? ' · ' + slot.holder : '') + (slot.reason ? ' · ' + slot.reason : '');
    }
    const layer = s.out.layerState ? s.out.layerState() : null;
    if (layer && layer.state === 'suspended') return t('HUD: hidden under another app', 'HUD: ascuns sub alta aplicatie');
    if (layer && layer.state === 'waiting') return t('HUD: waiting', 'HUD: in asteptare') + (layer.reason ? ' · ' + layer.reason : '');
    if (layer && layer.state === 'error') return t('HUD: refused', 'HUD: refuzat') + (layer.reason ? ' · ' + layer.reason : '');
    if (layer && layer.state === 'shown') return t('HUD: shown', 'HUD: afisat');
    return t('HUD renderer connected', 'Renderer HUD conectat');
}

function wireMenu({ app, ui, settings, background, language, preview, renderDemo = () => {}, driveRows }) {
    const { t } = language;
    const canAdjust = () => !!settings.get('indicators') || !!(preview && preview.selected() === 'indicators');
    ui.onClick('HR_IND_DEMO', () => { if (preview) preview.toggle('indicators'); render(); });
    ui.onClick('HR_ETA_DEMO', () => { if (preview) preview.toggle('eta'); render(); });
    const drawn = new Map();
    const get = (key) => {
        const { base, min, max } = AXES[key], value = settings.get(key);
        return Number.isInteger(value) ? Math.max(min, Math.min(max, value)) : base;
    };
    const set = (key, value) => { if (settings.get(key) !== value) settings.set(key, value); };
    const write = (method, id, value) => {
        const key = method + id;
        if (drawn.get(key) === value) return;
        drawn.set(key, value);
        ui[method](id, value);
    };
    const pages = ['MAIN', 'HUD_IND', 'HUD_ETA'];
    function selected(id) {
        const [key, values] = CHOICES[id];
        write('selected', id, Math.max(0, values.indexOf(settings.get(key))));
    }
    function render() {
        const s = background;
        if (ui.isVisible('MAIN')) {
            const fresh = language.render('MAIN');
            if (driveRows) driveRows.render(fresh);
            selected('HR_BRIGHTNESS');
            write('text', 'HR_RENDERER', rendererText(s, t));
        }
        if (ui.isVisible('HUD_IND')) {
            if (language.render('HUD_IND')) drawn.clear();
            const view = s ? s.view() : { direction: 'off' };
            write('checked', 'HR_IND', !!settings.get('indicators'));
            write('checked', 'HR_STREAKS', settings.get('turnStreaks') !== false);
            // during the demo, what the renderer says of the HUD: shown, or why not
            write('text', 'HR_IND_STATUS', preview && preview.selected() === 'indicators' ? rendererText(s, t) : t(...(LABELS[view.direction] || LABELS.off)) + beatText(s, t));
            write('selected', 'HR_SHIFT', Math.max(0, SHIFTS.indexOf(Number(settings.get('indicatorShift')) || 0)));
            write('text', 'HR_POSITION', t('Position: X ', 'Pozitie: X ') + get('indicatorX') + ', Y ' +
                get('indicatorY') + t(' px · Gap ', ' px · Distanta ') + get('indicatorGap') + ' px');
            for (const [name, [key, delta]] of Object.entries(MOVES)) {
                const next = get(key) + delta;
                write('enabled', 'HR_' + name, canAdjust() && next >= AXES[key].min && next <= AXES[key].max);
            }
            write('enabled', 'HR_RESET', canAdjust() && Object.keys(AXES).some(key => get(key) !== AXES[key].base));
            renderDemo('HUD_IND', write);
        }
        if (ui.isVisible('HUD_ETA')) {
            if (language.render('HUD_ETA')) drawn.clear();
            const eta = !!settings.get('eta');
            write('checked', 'HR_ETA', eta);
            write('text', 'HR_ETA_STATUS', !eta ? t('ETA disabled', 'Estimare dezactivata') :
                !s || !s.state.awake ? t('Waiting for READY', 'Asteapta starea READY') : s.view().eta || s.etaStatus(t));
            write('text', 'HR_ETA_DETAIL', s && s.state.awake ? s.state.etaDiagnostics(t) : t('CarPlay route: —', 'Traseu CarPlay: —'));
            selected('HR_ETA_POSITION');
            renderDemo('HUD_ETA', write);
        }
    }
    ui.onClick('HR_SHIFT', ({ row }) => { if (SHIFTS[row] !== undefined) set('indicatorShift', SHIFTS[row]); });
    ui.onClick('HR_STREAKS', () => set('turnStreaks', settings.get('turnStreaks') === false));
    ui.onClick('HR_IND', () => set('indicators', !settings.get('indicators')));
    ui.onClick('HR_ETA', () => set('eta', !settings.get('eta')));
    for (const [name, [key, delta]] of Object.entries(MOVES)) {
        ui.onClick('HR_' + name, () => {
            const next = get(key) + delta;
            if (canAdjust() && next >= AXES[key].min && next <= AXES[key].max) set(key, next);
        });
    }
    ui.onClick('HR_RESET', () => {
        if (canAdjust()) Object.keys(AXES).forEach(key => set(key, AXES[key].base));
    });
    for (const [id, [key, values]] of Object.entries(CHOICES)) {
        ui.onClick(id, ({ row }) => { if (values[row]) set(key, values[row]); });
    }
    let timer;
    function visible() {
        clearInterval(timer);
        if (!pages.some(page => ui.isVisible(page))) return;
        drawn.clear();
        render();
        timer = setInterval(render, 1000);
    }
    settings.onChange(render);
    ui.onVisible(name => { if (pages.includes(name)) visible(); });
    app.on('shutdown', () => clearInterval(timer));
    visible();
}

module.exports = { wireMenu, rendererText };
