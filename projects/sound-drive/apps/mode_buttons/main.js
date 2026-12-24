'use strict';

/**
 * M1 / M2 buttons: chooses which driving modes the SPORT and the hybrid button go through. The one thing it changes in
 * the car is the driving mode, asked for as the car's own switch does, and only right after the driver changed it.
 */
const mgu = require('./kit/mgu');
const { conditionOf } = require('./kit/car');
const { menuLanguage } = require('./kit/menu-language');
const { watchRetry } = require('./kit/watch-retry');
const { createCycle, BOOST_RAW } = require('./cycle');

const FES = 'de.bmw.infotainment.drivingexcitement.FES', CONDITION = 'de.bmw.infrastructure.VehicleCondition';
const NAMES = { boost: ['XtraBoost', 'XtraBoost'], sport: ['Sport', 'Sport'], individual: ['Sport Individual', 'Sport Individual'],
    hybrid: ['Hybrid', 'Hybrid'], hybridEco: ['Hybrid Eco Pro', 'Hybrid Eco Pro'], hybridComfort: ['Hybrid Comfort', 'Hybrid Comfort'],
    electric: ['Electric', 'Electric'], electricIndividual: ['Electric Individual', 'Electric Individual'], battery: ['Battery Control', 'Battery Control'] };
const CHOICES = ['none', 'boost', 'individual', 'sport', 'hybrid', 'hybridEco', 'hybridComfort', 'electric', 'electricIndividual', 'battery'];
const ROWS = { m1: ['m1First', 'm1Second', 'm1Third'], m2: ['m2First', 'm2Second', 'm2Third'], both: ['bothFirst'] };
const ROW_IDS = { m1First: 'MB_M1_1', m1Second: 'MB_M1_2', m1Third: 'MB_M1_3', m2First: 'MB_M2_1', m2Second: 'MB_M2_2', m2Third: 'MB_M2_3',
    bothFirst: 'MB_BOTH_1' };

/** A button's modes in turn; none when its first row leaves it to the car. */
function listOf(settings, button) {
    if (settings.get('enabled') !== true) return [];
    const chosen = ROWS[button].map(key => settings.get(key)).filter(key => CHOICES.indexOf(key) > 0);
    return CHOICES.indexOf(settings.get(ROWS[button][0])) > 0 ? chosen.filter((key, index) => chosen.indexOf(key) === index) : [];
}

/** The request the car's own switch sends (after eDrive's Battery Control, idrive7-apps, MIT). */
const request = raw => ({
    operationTargetModeDrivingExperience: raw,
    operationSetupStartUpModusDrivingExperience: 'SIGNAL_UNBEFUELLT',
    operationUpdateTargetModusDrivingExperience: 3,
});

function background({ app, settings, signals, log }) {
    let fes = null;             // the one connection that also hears the mode
    const listeners = new Set();
    const learned = () => { try { return JSON.parse(settings.get('boostValue') || 'null'); } catch (error) { return null; } };
    const cycle = createCycle({
        list: button => listOf(settings, button),
        learned,
        learn: raw => settings.set('boostValue', JSON.stringify(raw)),
        send: raw => (fes && fes.proxy ? Promise.resolve(signals.set(fes.proxy, 'fesVehicleDynamicSwitchHMI', request(raw), 4000)) : Promise.reject(new Error('no FES connection')))
            .catch(error => { log.warn('driving mode: ' + error); throw error; }),
        changed: () => listeners.forEach(listener => listener()),
        now: () => { const [s, ns] = process.hrtime(); return s * 1000 + ns / 1e6; },
        setTimeout, clearTimeout,
    });
    // the car says its state twice, with and without a checksum; some send only the second
    const condition = value => {
        const state = conditionOf(value && value.statusConditionVehicle);
        if (state !== undefined) cycle.setReady(state === 10);
    };
    const watches = [
        watchRetry(signals, FES, '1', { statusFESVehicleDynamicSwitchHMI: value => cycle.heard(value) }, log, { onAttach: made => { fes = made; } }),
        watchRetry(signals, CONDITION, '1', { VehicleCondition: condition, vehicleConditionNoCrc: condition }, log),
    ];
    app.on('shutdown', () => {
        cycle.stop();
        watches.forEach(watch => watch.stop());
    });
    return { cycle, learned, listen: listener => { listeners.add(listener); return () => listeners.delete(listener); } };
}

function start(ctx) {
    const { ui, app, settings, background: service } = ctx;
    const language = menuLanguage(ctx), { t } = language, shown = new Map();
    const write = (id, value, how) => { if (shown.get(id) !== value) { shown.set(id, value); how(value); } };
    const name = key => NAMES[key] ? t(...NAMES[key]) : key || '—';
    function problem() {
        const { problem: what } = service.cycle.state;
        if (what) return t('The car did not go to ', 'Masina nu a trecut in ') + name(what);
        return settings.get('enabled') === true ? t('Working', 'Functioneaza') : t('Off: the buttons are as BMW made them', 'Oprit: butoanele merg ca de la BMW');
    }
    function asked() {
        const { asked: key, tries, answer } = service.cycle.state;
        if (!key) return t('Asked for: nothing yet', 'Cerut: nimic inca');
        const what = { sent: t('sent', 'trimis'), taken: t('taken, waiting', 'primit, astept'), reached: t('done', 'reusit') };
        return t('Asked for: ', 'Cerut: ') + name(key) + ' x' + tries + ', ' + (what[answer] || String(answer).slice(0, 60));
    }
    function render() {
        if (!ui.isVisible('MAIN')) return;
        if (language.render()) shown.clear();
        write('MB_ON', settings.get('enabled') === true, value => ui.checked('MB_ON', value));
        for (const [key, id] of Object.entries(ROW_IDS)) write(id, Math.max(0, CHOICES.indexOf(settings.get(key))), value => ui.selected(id, value));
        if (!service) return;
        write('MB_MODE', t('Mode now: ', 'Mod acum: ') + name(service.cycle.mode()), value => ui.text('MB_MODE', value));
        write('MB_STATE', problem(), value => ui.text('MB_STATE', value));
        const ready = service.cycle.ready();
        write('MB_READY', t('Car: ', 'Masina: ') + (ready === null ? t('state not known yet', 'stare necunoscuta inca') : ready ? 'READY' : t('not ready to drive', 'nu e in READY')), value => ui.text('MB_READY', value));
        write('MB_ASKED', asked(), value => ui.text('MB_ASKED', value));
        const boost = service.learned();
        write('MB_FORGET', t('Learn XtraBoost again (now: ', 'Invata din nou XtraBoost (acum: ') + (boost === null ? BOOST_RAW : boost) + ')', value => ui.text('MB_FORGET', value));
        write('MB_LAST', t('Last: ', 'Ultimele: ') + (service.cycle.history.map(name).join(' > ') || '—'), value => ui.text('MB_LAST', value));
    }
    ui.onClick('MB_ON', () => settings.set('enabled', settings.get('enabled') !== true));
    for (const [key, id] of Object.entries(ROW_IDS)) ui.onClick(id, ({ row }) => { if (CHOICES[row]) settings.set(key, CHOICES[row]); });
    ui.onClick('MB_TEST_1', () => { if (service) service.cycle.test('boost'); });
    ui.onClick('MB_TEST_2', () => { if (service) service.cycle.test('individual'); });
    ui.onClick('MB_FORGET', () => settings.set('boostValue', ''));
    ui.onVisible((page, open) => { if (page === 'MAIN' && open) { shown.clear(); render(); } });
    settings.onChange(render);
    const silence = service ? service.listen(render) : () => {};
    app.on('shutdown', silence);
    render();
}

mgu.run({ background, start });
