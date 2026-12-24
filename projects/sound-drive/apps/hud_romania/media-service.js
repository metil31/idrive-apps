'use strict';

const { decodeTrack, field, isPlaying } = require('./media');
const { MediaOutput } = require('./media-view');
const { watchRetry } = require('./kit/watch-retry');

const CONDITION = 'de.bmw.infrastructure.VehicleCondition';
const MEDIA = 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer';

function startService(ctx, deps) {
    const { signals, settings, log, app } = ctx;
    const out = new MediaOutput(deps.makeMediaClient || deps.makeClient, deps.Canvas, deps.ScaledCanvas, undefined, deps.now);
    let awake = false, track = null, playing = false, stopped = false, player = null, wasAvailable = false, timer = null, media;
    const outputTrack = () => settings.get('enabled') && awake && player && player.available && playing ? track : null;
    const sampleTrack = { title: 'Demo · Midnight Drive Through The Carpathians', artist: 'Metil' };
    const tick = () => {
        if (stopped) return;
        const available = !!(player && player.available);
        if (wasAvailable && !available) { track = null; playing = false; }
        wasAvailable = available;
        const sample = deps.preview && deps.preview();
        const target = sample === 'mediaHud' ? 'hud' : sample === 'mediaCluster' ? 'cluster' : null;
        const display = target ? { get: key => key === 'show' ? target : settings.get(key), boost: settings.boost } : settings;
        const activeTrack = target ? sampleTrack : outputTrack();
        out.update(activeTrack, display);
        if (out.client && out.client.veil) out.client.veil(!target && !!settings.veiled && settings.veiled());
        const waitingForArt = activeTrack && out.artwork.needsRetry();
        if (waitingForArt && timer === null) {
            timer = setInterval(tick, 1000);
            if (timer.unref) timer.unref();
        } else if (!waitingForArt && timer !== null) {
            clearInterval(timer);
            timer = null;
        }
    };
    const condition = watchRetry(signals, CONDITION, '1', {
        VehicleCondition: (value) => {
            const ready = deps.conditionOf(field(value, 'statusConditionVehicle')) === 10;
            const becameReady = ready && !awake;
            awake = ready;
            if (becameReady && media) media.refresh();
            tick();
        },
    }, log, { pollMs: 10000, poll: () => settings.get('enabled') });
    media = watchRetry(signals, MEDIA, 'CarPlayMedia', {
        currentItemMetadata: (value) => {
            const next = decodeTrack(value);
            if (!next || !track || next.title !== track.title || next.artist !== track.artist) out.newSong();
            track = next;
            tick();
        },
        currentItemTime: (value) => { out.setTime(field(value, 'currentItemTime')); tick(); },
        playerState: (value) => { playing = isPlaying(value); tick(); },
    }, log, {
        pollMs: 6000, poll: () => awake && settings.get('enabled'),
        onAttach: (sub) => { player = sub; tick(); },
        onAvailability: (available) => {
            if (!available) { track = null; playing = false; }
            tick();
        },
    });
    settings.onChange(key => {
        if ((key === 'mediaEnabled' || key === 'enabled' || key === '_profile') && awake && settings.get('enabled')) media.refresh();
        tick();
    });
    const stop = () => {
        if (stopped) return;
        stopped = true;
        clearInterval(timer);
        out.stop();
        condition.stop();
        media.stop();
    };
    if (app && typeof app.on === 'function') app.on('shutdown', stop);
    function status(t = en => en) {
        if (!settings.get('enabled')) return t('Display disabled', 'Afisare dezactivata');
        if (!awake) return t('Waiting for READY', 'Asteapta starea READY');
        if (!player || !player.available) return t('Waiting for CarPlay audio', 'Asteapta sursa audio CarPlay');
        if (!playing || !track) return t('Waiting for playback', 'Asteapta redarea');
        if (!out.ready) return t('Waiting for renderer', 'Asteapta rendererul');
        if (out.layers.cluster) return out.layers.hud ? t('Media on HUD and cluster', 'Media pe HUD si pe bord') : t('Media on cluster', 'Media pe bord');
        if (settings.get('show') === 'cluster') return t('Waiting for cluster overlay', 'Asteapta afisajul pe bord');
        return settings.get('show') === 'both' ? t('Media on HUD · waiting for cluster', 'Media pe HUD · asteapta bordul') : t('Media on HUD', 'Media pe HUD');
    }
    return { status, track: outputTrack, tick, stop };
}

module.exports = { startService };
