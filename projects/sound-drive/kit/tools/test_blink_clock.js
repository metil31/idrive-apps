'use strict';
// The turn signals in step with the car's lamps: the beat measured from each kind of message, late ones evened out.
const assert = require('assert');
const { BlinkClock, lampLit, beatWatches } = require('../runtime/blink-clock');
const { CYCLE_MS } = require('../runtime/indicators');

const error = (clock, at, from, period) => {        // how far the clock is from the lamp, in ms
    const off = ((at - from) % period) / period - clock.phase(at) / CYCLE_MS;
    return Math.abs(off - Math.round(off)) * period;
};
for (const [source, period, late] of [['lamp', 640, 20], ['cds', 700, 60], ['repeat', 655, 60], ['lamp', 900, 0]]) {
    const clock = new BlinkClock();
    let seed = 7;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    clock.start(1000 + 15);
    for (let flash = 0; flash < 12; flash++) {
        const at = 1000 + flash * period + late * random();
        clock.flash(source, at);
        if (source === 'repeat') clock.flash(source, at + 80);
        if (flash > 5) for (const ms of [120, 400]) assert.ok(error(clock, at + ms, 1000, period) <= late * 0.8 + 12, source + ' ' + period + ': ' + error(clock, at + ms, 1000, period));
    }
    assert.ok(Math.abs(clock.period - period) < 25, source + ': ' + clock.period);
    // the next signal is right from its first flash
    clock.start(50000);
    assert.ok(error(clock, 50000 + 1.4 * period, 50000, period) < 25);
}
// the lamp's own message is worth more than a repeated one
const both = new BlinkClock();
both.start(0); both.flash('repeat', 90); both.flash('lamp', 30); both.flash('repeat', 760); both.flash('lamp', 690);
assert.deepStrictEqual([both.source, Math.round(both.phase(690) + 1) % CYCLE_MS < 25], ['lamp', true]);
// nothing from the car: its own beat goes on
const alone = new BlinkClock();
alone.start(500);
assert.strictEqual(Math.round(alone.phase(500 + CYCLE_MS * 3 + 100)), 100);
assert.deepStrictEqual([{ statusIndicateDirection: 0 }, { statusIndicateDirection: 2 }, { statusIndicateDirection: 255 }, { statusIndicateDirection: 'BEIDE_BLINKER_EIN' }, {}].map(lampLit), [false, true, null, true, null]);
// from the messages
let time = 0, told = [];
const clock = new BlinkClock(), flash = clock.flash.bind(clock);
clock.flash = (source, at) => { told.push([source, at]); flash(source, at); };
const sources = beatWatches(clock, () => 'left', () => time), light = sources[0][2], cds = sources[1][2], left = { controlIndicateDirection: 3 };
light.StatusFunctionsIndicators(left); light.StatusFunctionsIndicators2(left);
time = 80; light.StatusFunctionsIndicators2(left);
time = 650; light.StatusFunctionsIndicators2(left);
time = 700; light.Indicators({ statusIndicateDirection: 1 }); light.Indicators({ statusIndicateDirection: 1 });
time = 1000; light.Indicators({ statusIndicateDirection: 0 }); cds.statusIndicate({ statusIndicateDirection: 1 });
assert.deepStrictEqual(told, [['repeat', 80], ['repeat', 650], ['lamp', 700], ['cds', 1000]]);
console.log('Blink clock: beat, late messages, sources and the next signal pass');
