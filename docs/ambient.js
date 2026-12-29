'use strict';

/*
 * ambient.js — Generative dual-loop tape-delay Web Audio synthesizer.
 *
 * Architecture:
 * - Three asynchronous, coprime-length loops in A-flat major (7, 11, and 5 steps)
 *   that drift slowly in and out of phase with subtle generative variation.
 * - Softly detuned sine + low-passed triangle voices with click-free slow envelopes.
 * - Dual cross-fed stereo tape-style delay loop (3.15s L / 4.65s R) with warm damping.
 * - Algorithmic 4.8s stereo ConvolverNode hall reverb (zero external audio files).
 * - Soft compressor + subsonic HPF so overlapping voices stay velvety and never clip.
 */

(function () {
  var AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    window.FieldAmbient = null;
    return;
  }

  /* A-flat major / F minor consonant palette (warm, calm, slightly darker than C major) */
  var BASS_POOL = [
    103.83, /* Ab2 */
    130.81, /* C3  */
    138.59, /* Db3 */
    155.56, /* Eb3 */
    174.61  /* F3  */
  ];

  var LOW_MELODY_POOL = [
    207.65, /* Ab3 */
    233.08, /* Bb3 */
    261.63, /* C4  */
    311.13, /* Eb4 */
    349.23, /* F4  */
    392.00, /* G4  */
    415.30  /* Ab4 */
  ];

  var HIGH_MELODY_POOL = [
    311.13, /* Eb4 */
    349.23, /* F4  */
    392.00, /* G4  */
    415.30, /* Ab4 */
    466.16, /* Bb4 */
    523.25, /* C5  */
    622.25  /* Eb5 */
  ];

  /* Initial sparse phrases (null = rest); coprime lengths 7, 11, 5 drift continuously */
  var phrases = {
    a: [207.65, null, 261.63, 311.13, null, 349.23, null],
    b: [null, 415.30, null, null, 523.25, null, 466.16, null, 392.00, null, 311.13],
    bass: [103.83, null, 155.56, null, 138.59]
  };

  var ctx = null;
  var master = null;
  var busInput = null;
  var schedulerId = null;
  var isPlaying = false;
  var voices = null;

  function buildReverbIR(audioCtx, durationSec) {
    var rate = audioCtx.sampleRate;
    var length = Math.floor(rate * durationSec);
    var buffer = audioCtx.createBuffer(2, length, rate);
    var attackSamples = Math.floor(rate * 0.045);

    for (var ch = 0; ch < 2; ch++) {
      var data = buffer.getChannelData(ch);
      /* Single-pole low-pass state for smooth high-frequency damping in the reverb tail */
      var lp = 0;
      for (var i = 0; i < length; i++) {
        var norm = i / length;
        var white = Math.random() * 2 - 1;
        /* Gradually darken the tail: brighter early bloom, warmer late decay */
        var alpha = 0.28 * (1 - norm * 0.72);
        lp += alpha * (white - lp);

        var env = Math.pow(1 - norm, 2.75);
        if (i < attackSamples) {
          env *= i / attackSamples;
        }
        data[i] = lp * env;
      }
    }
    return buffer;
  }

  function initAudioGraph() {
    if (ctx) return;
    ctx = new AudioCtx();

    /* Subsonic filter -> gentle warmth rolloff -> soft compressor -> master gain */
    busInput = ctx.createGain();
    busInput.gain.value = 1.0;

    var dryGain = ctx.createGain();
    dryGain.gain.value = 0.42;

    /* Dual cross-fed stereo tape delay (Revox loop feel) */
    var delayL = ctx.createDelay(6.0);
    var delayR = ctx.createDelay(6.0);
    delayL.delayTime.value = 3.15;
    delayR.delayTime.value = 4.65;

    var tapeFilterL = ctx.createBiquadFilter();
    tapeFilterL.type = 'lowpass';
    tapeFilterL.frequency.value = 1350;
    tapeFilterL.Q.value = 0.5;

    var tapeFilterR = ctx.createBiquadFilter();
    tapeFilterR.type = 'lowpass';
    tapeFilterR.frequency.value = 1200;
    tapeFilterR.Q.value = 0.5;

    var fbL = ctx.createGain();
    var fbR = ctx.createGain();
    fbL.gain.value = 0.36;
    fbR.gain.value = 0.34;

    var delayMerger = ctx.createChannelMerger(2);
    var delayWet = ctx.createGain();
    delayWet.gain.value = 0.40;

    /* Feed dry bus into both tape lines, cross-feeding L <-> R with warm damping */
    busInput.connect(delayL);
    busInput.connect(delayR);

    delayL.connect(tapeFilterL);
    tapeFilterL.connect(fbL);
    fbL.connect(delayR);
    tapeFilterL.connect(delayMerger, 0, 0);

    delayR.connect(tapeFilterR);
    tapeFilterR.connect(fbR);
    fbR.connect(delayL);
    tapeFilterR.connect(delayMerger, 0, 1);

    delayMerger.connect(delayWet);

    /* Lush algorithmic stereo hall reverb fed by both dry voices and tape echoes */
    var convolver = ctx.createConvolver();
    convolver.normalize = true;
    convolver.buffer = buildReverbIR(ctx, 4.8);

    var reverbSend = ctx.createGain();
    reverbSend.gain.value = 0.72;

    var reverbWet = ctx.createGain();
    reverbWet.gain.value = 0.74;

    busInput.connect(reverbSend);
    delayMerger.connect(reverbSend);
    reverbSend.connect(convolver);
    convolver.connect(reverbWet);

    /* Output mastering stage */
    var sum = ctx.createGain();
    sum.gain.value = 1.0;

    busInput.connect(dryGain);
    dryGain.connect(sum);
    delayWet.connect(sum);
    reverbWet.connect(sum);

    var hpf = ctx.createBiquadFilter();
    hpf.type = 'highpass';
    hpf.frequency.value = 38;

    var polishLpf = ctx.createBiquadFilter();
    polishLpf.type = 'lowpass';
    polishLpf.frequency.value = 4200;
    polishLpf.Q.value = 0.45;

    var comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 18;
    comp.ratio.value = 3;
    comp.attack.value = 0.06;
    comp.release.value = 0.3;

    master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, ctx.currentTime);

    sum.connect(hpf);
    hpf.connect(polishLpf);
    polishLpf.connect(comp);
    comp.connect(master);
    master.connect(ctx.destination);
  }

  function scheduleVoiceNote(freq, startTime, opts) {
    if (!ctx || !busInput) return;

    var attack = opts.attack;
    var sustain = opts.sustain;
    var release = opts.release;
    var peak = opts.gain;
    var total = attack + sustain + release;

    /* Primary sine + soft slightly detuned triangle for warm analog body */
    var osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(freq, startTime);

    var osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freq, startTime);
    osc2.detune.setValueAtTime(opts.detune || 2.8, startTime);

    var osc2Gain = ctx.createGain();
    osc2Gain.gain.value = opts.triMix || 0.14;

    /* Per-note warm low-pass filter with subtle opening during attack */
    var filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.6;
    filter.frequency.setValueAtTime(Math.max(240, freq * 1.4), startTime);
    filter.frequency.linearRampToValueAtTime(Math.min(1900, freq * 3.1), startTime + attack);
    filter.frequency.exponentialRampToValueAtTime(Math.max(220, freq * 1.25), startTime + total);

    var env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peak, startTime + attack);
    env.gain.setValueAtTime(peak * 0.92, startTime + attack + sustain);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + total);

    osc1.connect(filter);
    osc2.connect(osc2Gain);
    osc2Gain.connect(filter);
    filter.connect(env);

    var panner = null;
    if (ctx.createStereoPanner) {
      panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(opts.pan || 0, startTime);
      env.connect(panner);
      panner.connect(busInput);
    } else {
      env.connect(busInput);
    }

    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + total + 0.08);
    osc2.stop(startTime + total + 0.08);

    osc1.onended = function () {
      osc1.disconnect();
      osc2.disconnect();
      osc2Gain.disconnect();
      filter.disconnect();
      env.disconnect();
      if (panner) panner.disconnect();
    };
  }

  function mutatePhrase(arr, pool, restChance) {
    if (Math.random() > 0.32) return;
    var slot = Math.floor(Math.random() * arr.length);
    if (Math.random() < restChance) {
      /* Ensure at least 2 notes remain in the loop */
      var active = arr.filter(Boolean).length;
      if (active > 2) arr[slot] = null;
    } else {
      arr[slot] = pool[Math.floor(Math.random() * pool.length)];
    }
  }

  function resetVoices(now) {
    voices = [
      {
        name: 'bass',
        phrase: phrases.bass,
        pool: BASS_POOL,
        restChance: 0.42,
        stepDur: 7.4,
        idx: 0,
        nextTime: now + 0.25,
        opts: { attack: 1.5, sustain: 1.6, release: 4.6, gain: 0.18, triMix: 0.08, detune: 1.6, pan: 0 }
      },
      {
        name: 'a',
        phrase: phrases.a,
        pool: LOW_MELODY_POOL,
        restChance: 0.42,
        stepDur: 3.35,
        idx: 0,
        nextTime: now + 0.85,
        opts: { attack: 0.85, sustain: 0.65, release: 3.4, gain: 0.13, triMix: 0.14, detune: 2.6, pan: -0.26 }
      },
      {
        name: 'b',
        phrase: phrases.b,
        pool: HIGH_MELODY_POOL,
        restChance: 0.52,
        stepDur: 3.95,
        idx: 0,
        nextTime: now + 2.6,
        opts: { attack: 1.05, sustain: 0.55, release: 3.9, gain: 0.095, triMix: 0.12, detune: -2.4, pan: 0.28 }
      }
    ];
  }

  function tick() {
    if (!ctx || !isPlaying || ctx.state !== 'running') return;
    /* 1.8s lookahead stays sample-accurate even when background tabs throttle setInterval to 1s */
    var horizon = ctx.currentTime + 1.8;
    for (var i = 0; i < voices.length; i++) {
      var v = voices[i];
      /* Catch up cleanly if the browser tab was backgrounded */
      if (v.nextTime < ctx.currentTime - 1.0) {
        v.nextTime = ctx.currentTime + 0.15;
      }
      while (v.nextTime < horizon) {
        var freq = v.phrase[v.idx];
        if (freq) {
          /* Tiny human-like micro-timing drift (+/- 45ms) */
          var drift = (Math.random() - 0.5) * 0.09;
          scheduleVoiceNote(freq, Math.max(ctx.currentTime + 0.02, v.nextTime + drift), v.opts);
        }
        v.idx = (v.idx + 1) % v.phrase.length;
        if (v.idx === 0) {
          mutatePhrase(v.phrase, v.pool, v.restChance);
        }
        v.nextTime += v.stepDur;
      }
    }
  }

  function start() {
    initAudioGraph();
    return ctx.resume().then(function () {
      if (ctx.state !== 'running') return false;
      if (!isPlaying) {
        isPlaying = true;
        resetVoices(ctx.currentTime);
        var now = ctx.currentTime;
        master.gain.cancelScheduledValues(now);
        master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), now);
        master.gain.linearRampToValueAtTime(0.32, now + 2.2);
        tick();
        if (!schedulerId) {
          schedulerId = setInterval(tick, 140);
        }
      }
      return true;
    }).catch(function () {
      return false;
    });
  }

  function stop() {
    if (!ctx || !isPlaying) return;
    isPlaying = false;
    if (schedulerId) {
      clearInterval(schedulerId);
      schedulerId = null;
    }
    var now = ctx.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), now);
    master.gain.linearRampToValueAtTime(0.0001, now + 0.35);
    setTimeout(function () {
      if (!isPlaying && ctx && ctx.state === 'running') {
        ctx.suspend().catch(function () {});
      }
    }, 400);
  }

  window.FieldAmbient = {
    start: start,
    stop: stop,
    isPlaying: function () { return isPlaying; },
    state: function () { return ctx ? ctx.state : 'uninitialized'; }
  };
})();
