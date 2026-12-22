'use strict';

const SENSORS = [
    { id: 'oil', label: ['OIL', 'ULEI'], demo: 66, min: 60, max: 110, warm: 80, hot: 140, hotMin: 120, hotMax: 155 },
    { id: 'coolant', label: ['COOLANT', 'APA'], demo: 72, min: 60, max: 110, warm: 80, hot: 115, hotMin: 110, hotMax: 125 },
    { id: 'gearbox', label: ['GEARBOX', 'CUTIE'], demo: 48, min: 40, max: 100, warm: 60, hot: 120, hotMin: 100, hotMax: 140 },
];
const FRESH_MS = 25000;
const COOLED = 5;           // a hot reading leaves this many degrees under its limit

function decode(raw, offset = -48) {
    if (raw && typeof raw === 'object') raw = raw.value;
    if (!Number.isInteger(raw) || raw < 0 || raw >= 255) return null;
    const celsius = raw + offset;
    return celsius >= -45 && celsius <= 160 ? celsius : null;
}

class Temperatures {
    constructor() { this.reset(); }

    reset() {
        this.samples = new Map();
        this.warmed = new Set();
        this.hot = new Set();
        this.gearboxStart = null;
        this.gearboxMoves = false;
    }

    observe(id, value, now) {
        if (value === null) this.samples.delete(id);
        else this.samples.set(id, { value, now });
    }

    engine(data, now) {
        this.observe('oil', decode(data && data.temperatureEngineOilDrive), now);
        this.observe('coolant', decode(data && data.temperatureEngineDrive), now);
    }

    gearboxSignal(data, now) {
        const value = decode(data && data.valueTemperatureTransmissionOil);
        if (value === null) { this.samples.delete('gearboxSignal'); return; }
        if (this.gearboxStart === null) this.gearboxStart = value;
        if (Math.abs(value - this.gearboxStart) >= 1) this.gearboxMoves = true;
        if (this.gearboxMoves) this.observe('gearboxSignal', value, now);
    }

    get(id, now) {
        const fresh = key => {
            const sample = this.samples.get(key);
            return sample && now >= sample.now && now - sample.now <= FRESH_MS ? sample.value : null;
        };
        const value = fresh(id);
        return value === null && id === 'gearbox' ? fresh('gearboxSignal') : value;
    }

    /** Above its limit, until it is COOLED degrees under it. */
    overheating(settings, sensor, value) {
        const limit = Number(settings.get(sensor.id + 'Hot')) || sensor.hot;
        if (settings.get('hotAlert') === false || value <= limit - COOLED) this.hot.delete(sensor.id);
        else if (value >= limit) this.hot.add(sensor.id);
        return this.hot.has(sensor.id);
    }

    engineCold(settings, now) {
        for (const sensor of SENSORS.slice(0, 2)) {
            const value = this.get(sensor.id, now);
            if (value !== null) return value < (Number(settings.get(sensor.id + 'Warm')) || sensor.warm);
        }
        return false;
    }

    /** always: also what is warm (the "Always" choice of a display) */
    visible(settings, now, demo, always = settings.get('mode') === 'always') {
        const output = [];
        for (const sensor of SENSORS) {
            const { id } = sensor;
            if (demo === 'hot') { if (id === 'oil') output.push({ sensor, value: sensor.hot + 2, hot: true, warm: sensor.warm }); continue; }
            if (demo) { output.push({ sensor, value: sensor.demo, hot: false, warm: sensor.warm }); continue; }
            if (!settings.get(id)) { this.hot.delete(id); continue; }
            const value = this.get(id, now);
            if (value === null) { this.hot.delete(id); continue; }
            const threshold = Number(settings.get(id + 'Warm')) || sensor.warm;
            if (value >= threshold) this.warmed.add(id);
            const hot = this.overheating(settings, sensor, value);
            if (hot || always || !this.warmed.has(id)) output.push({ sensor, value, hot, warm: threshold });
        }
        return output;
    }
}

module.exports = { Temperatures, SENSORS, decode };
