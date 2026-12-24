/*
 * Generated music and sound effects with the Web Audio API.
 * No audio files: every drum, bass line and melody is synthesized.
 *
 * Timing: the music is scheduled ahead on the AudioContext clock (a short
 * lookahead loop), so beats land exactly on time even if the page stutters.
 * The game reads the same clock through audibleTime() / eventTime(), which
 * account for the speaker delay of the device.
 */
(function (root) {
  'use strict';

  var LOOKAHEAD = 0.15;   // seconds of audio scheduled in advance
  var TICK_MS = 25;       // how often the scheduler wakes up
  // A sound is heard this much after its start time: the compressor looks
  // 6 ms ahead and a drum takes 4 ms to rise (measured on rendered audio).
  var SOUND_DELAY = 0.01;
  var LEAD_GAIN = 1.6;     // the tune sits above the drums of the song
  var HOLD_TAIL = 0.05;   // seconds a held note takes to stop

  // Chord progressions as semitone offsets from the key root (MIDI note).
  var SONGS = [
    { root: 57, chords: [[0, 4, 7], [-3, 0, 4], [-7, -3, 0], [-5, -1, 2]] },  // A: I vi IV V
    { root: 55, chords: [[0, 4, 7], [5, 9, 12], [-3, 0, 4], [-5, -1, 2]] },   // G: I IV vi V
    { root: 53, chords: [[-3, 0, 4], [-7, -3, 0], [0, 4, 7], [-5, -1, 2]] },  // F: vi IV I V
    { root: 52, chords: [[0, 3, 7], [-4, 0, 3], [-9, -5, -2], [-2, 2, 5]] },  // E minor
    { root: 50, chords: [[0, 3, 7], [-4, 0, 3], [-7, -4, 0], [-5, -1, 2]] }   // D minor (boss)
  ];

  function midiToHz(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  // The instrument each character plays its skill charts on. oct moves it
  // from the song's middle register; filter (Hz) softens bright waves.
  var VOICES = {
    kettle: { type: 'triangle', oct: 0, decay: 0.22, vol: 0.2 },
    reed: { type: 'sine', oct: 12, decay: 0.3, vol: 0.22 },
    chime: { type: 'sine', oct: 24, decay: 0.6, vol: 0.15 },
    brio: { type: 'sawtooth', oct: 12, decay: 0.3, vol: 0.1, filter: 1800 },
    tamba: { type: 'triangle', oct: 12, decay: 0.15, vol: 0.18 },
    mira: { type: 'square', oct: 0, decay: 0.3, vol: 0.09, filter: 1400 },
    aria: { type: 'triangle', oct: 12, decay: 0.4, vol: 0.2 },
    baton: { type: 'triangle', oct: 0, decay: 0.3, vol: 0.2 },
    moth: { type: 'sine', oct: 12, decay: 0.35, vol: 0.2 },
    slug: { type: 'square', oct: 0, decay: 0.12, vol: 0.08, filter: 1000 },
    wisp: { type: 'sine', oct: 24, decay: 0.2, vol: 0.15 },
    golem: { type: 'sawtooth', oct: -12, decay: 0.35, vol: 0.12, filter: 600 },
    foe: { type: 'square', oct: -12, decay: 0.25, vol: 0.09, filter: 900 }
  };

  // Short soundtracks that take over from the battle loop while a phrase
  // plays, one per skill slot (every character's Skill 1 uses the same
  // one) and one for the foes' turn. The chart is the song's rhythm: its
  // notes are the kick, bass, snare and tune (see songNote), so every strong
  // beat you hear is one you press. A style adds only what doesn't compete
  // with that: chords (the song's chords by number, one per bar, in turn;
  // minor: the foes' own two instead) and quiet hats keeping time, given as
  // the steps of a 16-step bar (a list of lists changes them per bar).
  var QUARTERS = [0, 4, 8, 12];
  var EIGHTHS = [0, 2, 4, 6, 8, 10, 12, 14];
  var ALL16 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
  var STYLES = {
    // March: straight and square, the easiest to follow.
    basic: { chords: [0, 3], hat: QUARTERS },
    // Shuffle: the hats lean between the beats.
    skill1: { chords: [1, 2], hat: [2, 6, 10, 14] },
    // Drive: sixteenth hats under the quick notes.
    skill2: { chords: [2, 3], hat: ALL16 },
    // Anthem: a crash, wide chords, and hats that double up.
    ult: { chords: [0, 3, 2, 3], hat: [EIGHTHS, ALL16], crash: true, wide: true },
    // Hush: the foes' turn, in a minor key, sparse.
    foe: { minor: true, hat: [4, 12] }
  };
  var FOE_CHORDS = [[0, 3, 7], [-4, 0, 3]];

  function perBar(x, bar) {
    if (!x) return [];
    return Array.isArray(x[0]) ? x[bar % x.length] : x;
  }

  function Music() {
    this.ctx = null;
    this.master = null;
    this.musicBus = null;
    this.sfxBus = null;
    this.chartBus = null; // the song's part of a phrase, queued ahead; see silence()
    this.countBus = null; // count-in ticks, queued ahead too
    this.noise = null;
    this.timer = null;
    this.playing = false;
    this.bpm = 100;
    this.origin = 0;
    this.step = 0;
    this.song = SONGS[0];
    this.levels = { music: 0.8, sfx: 0.9, muted: false };
    this.parts = []; // phrase soundtracks: { step0, steps, style } on the step grid
  }

  // Must be called from a click or key press (browsers block audio before that).
  Music.prototype.init = function () {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    var AC = root.AudioContext || root.webkitAudioContext;
    this.ctx = new AC({ latencyHint: 'interactive' });
    var ctx = this.ctx;
    var comp = ctx.createDynamicsCompressor();
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.connect(comp);
    this.musicBus = ctx.createGain();
    this.musicBus.connect(this.master);
    this.sfxBus = ctx.createGain();
    this.sfxBus.connect(this.master);
    this.silence();
    this.applyLevels();
    // One second of white noise, reused by drums.
    var len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = this.noise.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  };

  // Music and sound effects (the notes you play, ticks, misses) each 0..1,
  // and a mute over both. Kept until the context exists, then applied.
  Music.prototype.setLevels = function (music, sfx, muted) {
    this.levels = { music: music, sfx: sfx, muted: !!muted };
    this.applyLevels();
  };

  Music.prototype.applyLevels = function () {
    if (!this.master) return;
    var l = this.levels;
    this.master.gain.value = l.muted ? 0 : 1;
    this.musicBus.gain.value = 0.45 * l.music;
    this.sfxBus.gain.value = 0.8 * l.sfx;
  };

  // ---- Clock --------------------------------------------------------------

  // Time on the AudioContext clock that the listener is hearing right now.
  Music.prototype.audibleTime = function () {
    return this.perfToContext(performance.now());
  };

  // Convert a performance.now()-style timestamp (like event.timeStamp)
  // to the AudioContext time that was audible at that moment.
  Music.prototype.perfToContext = function (perfMs) {
    var ctx = this.ctx;
    if (!ctx) return 0;
    var latency = (ctx.outputLatency || ctx.baseLatency || 0) + SOUND_DELAY;
    // While paused the clock stands still.
    if (ctx.state !== 'running') return ctx.currentTime - latency;
    var fallback = ctx.currentTime - latency - (performance.now() - perfMs) / 1000;
    if (ctx.getOutputTimestamp) {
      var ts = ctx.getOutputTimestamp();
      if (ts && ts.performanceTime > 0) {
        var t = ts.contextTime + (perfMs - ts.performanceTime) / 1000 - SOUND_DELAY;
        // A stale timestamp (for example just after unpausing) can be far off;
        // only trust it when it is close to the simple estimate.
        if (Math.abs(t - fallback) < 0.25) return t;
      }
    }
    return fallback;
  };

  Music.prototype.secondsPerBeat = function () { return 60 / this.bpm; };

  // ---- Song playback --------------------------------------------------------

  Music.prototype.start = function (bpm, songIndex) {
    this.stop();
    this.bpm = bpm;
    this.song = SONGS[songIndex % SONGS.length];
    this.origin = this.ctx.currentTime + 0.12;
    this.step = 0;
    this.parts = [];
    this.playing = true;
    var self = this;
    this.timer = setInterval(function () { self.schedule(); }, TICK_MS);
    this.schedule();
  };

  Music.prototype.stop = function () {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.playing = false;
  };

  // Drop every sound queued ahead: a phrase queues all its notes when it
  // starts, so leaving in the middle would let the rest ring on.
  Music.prototype.silence = function () {
    if (!this.ctx) return;
    if (this.chartBus) this.chartBus.disconnect();
    if (this.countBus) this.countBus.disconnect();
    this.chartBus = this.ctx.createGain();
    this.chartBus.connect(this.musicBus);
    this.countBus = this.ctx.createGain();
    this.countBus.connect(this.sfxBus);
  };

  Music.prototype.stepTime = function (step) {
    return this.origin + step * this.secondsPerBeat() / 4;
  };

  Music.prototype.schedule = function () {
    if (!this.playing || this.ctx.state !== 'running') return;
    var until = this.ctx.currentTime + LOOKAHEAD;
    var late = this.ctx.currentTime - 0.01;
    while (this.stepTime(this.step) < until) {
      // A step whose time has already passed (the page stalled) is dropped:
      // played now it would land off the beat.
      if (this.stepTime(this.step) >= late) this.playStep(this.step, this.stepTime(this.step));
      this.step++;
    }
  };

  // The phrase soundtrack playing at a step, if any.
  Music.prototype.partAt = function (step) {
    for (var i = 0; i < this.parts.length; i++) {
      var p = this.parts[i];
      if (step >= p.step0 && step < p.step0 + p.steps) return p;
    }
    return null;
  };

  // Hand `bars` bars starting at time `from` (a bar line) to a phrase
  // soundtrack. The loop comes back on the bar after. `triplets`: the chart
  // has some, so the hats keep to the beats instead of rubbing against them.
  Music.prototype.playPart = function (style, from, bars, triplets) {
    var step0 = Math.round((from - this.origin) / (this.secondsPerBeat() / 4));
    var keep = this.step - 64;
    this.parts = this.parts.filter(function (p) { return p.step0 + p.steps > keep && p.step0 < step0; });
    // A new phrase cuts short any soundtrack still running at its start.
    this.parts.forEach(function (p) { p.steps = Math.min(p.steps, step0 - p.step0); });
    this.parts.push({ step0: step0, steps: bars * 16, style: STYLES[style] ? style : 'basic', triplets: !!triplets });
  };

  // The chord (as numbers into the song's chord list, or explicit) at a step.
  Music.prototype.chordOfStep = function (step) {
    var song = this.song, root = song.root;
    var part = this.partAt(step);
    var bar = Math.floor(step / 16);
    var c;
    if (part) {
      var st = STYLES[part.style];
      var pb = Math.floor((step - part.step0) / 16);
      c = st.minor ? FOE_CHORDS[pb % FOE_CHORDS.length] : song.chords[st.chords[pb % st.chords.length] % song.chords.length];
    } else {
      c = song.chords[((bar % song.chords.length) + song.chords.length) % song.chords.length];
    }
    return c.map(function (x) { return root + x; });
  };

  // One 16th-note step: the battle loop, or the phrase soundtrack over it.
  Music.prototype.playStep = function (step, t) {
    var part = this.partAt(step);
    if (part) { this.playPartStep(part, step, t); return; }
    var s = step % 16;
    var bar = Math.floor(step / 16);
    var chord = this.song.chords[bar % this.song.chords.length];
    var root = this.song.root;

    if (s === 0 || s === 8 || (s === 10 && bar % 2 === 1)) this.kick(t, 0.9);
    if (s === 4 || s === 12) this.snare(t, 0.5);
    if (s % 2 === 0) this.hat(t, s % 4 === 2 ? 0.16 : 0.08);
    if (s % 4 === 0 || s === 14) this.bass(midiToHz(root - 24 + chord[0]), t, this.secondsPerBeat() * 0.45);
    // Bell-like arpeggio, sparse so the beat stays clear.
    var arp = [0, 1, 2, 1, 0, 2, 1, 2];
    if (s % 2 === 0) {
      var n = chord[arp[(s / 2) % arp.length]];
      this.pluck(midiToHz(root + 12 + n), t, 0.06);
    }
    if (s === 0) this.pad(chord.map(function (c) { return midiToHz(root + c); }), t, this.secondsPerBeat() * 3.8);
  };

  // A step of a phrase soundtrack: only its chords and hats. Drums, bass and
  // tune are the chart's notes, queued by songNote.
  Music.prototype.playPartStep = function (part, step, t) {
    var st = STYLES[part.style];
    var local = step - part.step0;
    var s = local % 16, bar = Math.floor(local / 16);
    if (st.crash && local === 0) this.noiseHit(t, 0.22, 1.4, 'highpass', 5000);
    if ((part.triplets ? QUARTERS : perBar(st.hat, bar)).indexOf(s) >= 0) this.hat(t, s % 4 === 0 ? 0.1 : 0.07);
    if (s !== 0) return;
    var chord = this.chordOfStep(step);
    if (st.wide) chord = chord.concat([chord[0] + 12, chord[1] + 12]);
    this.pad(chord.map(function (m) { return midiToHz(m); }), t, this.secondsPerBeat() * 3.8);
  };

  // ---- Instruments ------------------------------------------------------------

  // A short sound dies away over `decay`. With `hold` it settles after the
  // hit, so beats in the other lane stay clear, and rings on softly until it
  // stops there: you hear where a long note ends.
  Music.prototype.env = function (bus, t, peak, decay, hold) {
    var g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    if (hold) {
      g.gain.exponentialRampToValueAtTime(peak * 0.3, t + Math.min(0.12, hold / 2));
      g.gain.exponentialRampToValueAtTime(peak * 0.2, t + hold);
    }
    g.gain.exponentialRampToValueAtTime(0.0001, t + (hold ? hold + HOLD_TAIL : decay));
    g.connect(bus);
    return g;
  };

  Music.prototype.kick = function (t, vol, bus) {
    var o = this.ctx.createOscillator();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    o.connect(this.env(bus || this.musicBus, t, vol, 0.32));
    o.start(t); o.stop(t + 0.35);
  };

  Music.prototype.noiseHit = function (t, vol, decay, type, freq, bus) {
    var src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    var f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq;
    src.connect(f);
    f.connect(this.env(bus || this.musicBus, t, vol, decay));
    src.start(t, Math.random() * 0.5); src.stop(t + decay + 0.02);
  };

  Music.prototype.snare = function (t, vol, bus) {
    this.noiseHit(t, vol, 0.16, 'highpass', 1400, bus);
    this.tone(190, t, vol * 0.5, 0.08, 'triangle', bus);
  };

  Music.prototype.hat = function (t, vol) {
    this.noiseHit(t, vol, 0.04, 'highpass', 7000);
  };

  Music.prototype.tone = function (hz, t, vol, decay, type, bus) {
    var o = this.ctx.createOscillator();
    o.type = type || 'sine';
    o.frequency.value = hz;
    o.connect(this.env(bus || this.musicBus, t, vol, decay));
    o.start(t); o.stop(t + decay + 0.02);
  };

  Music.prototype.bass = function (hz, t, len, bus, hold) {
    var o = this.ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = hz;
    var f = this.ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 420;
    o.connect(f);
    f.connect(this.env(bus || this.musicBus, t, 0.32, len, hold));
    o.start(t); o.stop(t + Math.max(len, (hold || 0) + HOLD_TAIL) + 0.02);
  };

  Music.prototype.pluck = function (hz, t, vol) {
    this.tone(hz, t, vol, 0.25, 'triangle');
  };

  Music.prototype.pad = function (freqs, t, len) {
    var self = this;
    freqs.forEach(function (hz) {
      var o = self.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = hz;
      var g = self.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.035, t + 0.3);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(g); g.connect(self.musicBus);
      o.start(t); o.stop(t + len + 0.05);
    });
  };

  // ---- Sound effects (played on the sfx bus) ----------------------------------

  // The chord the music plays at time t, as MIDI notes (root position):
  // the battle loop's, or the phrase soundtrack's while one plays.
  Music.prototype.chordAt = function (t) {
    if (!this.playing) return this.song.chords[0].map(function (c) { return this.song.root + c; }, this);
    var step = Math.floor((t - this.origin) / (this.secondsPerBeat() / 4) + 1e-6);
    return this.chordOfStep(Math.max(0, step));
  };

  // Count-in tick before a phrase, scheduled at time t: the chord's root,
  // two octaves up, so it sits in the song's key.
  Music.prototype.tick = function (t, accent) {
    var root = this.chordAt(t)[0];
    this.tone(midiToHz(root + (accent ? 36 : 24)), t, 0.2, 0.05, 'square', this.countBus);
  };

  // The MIDI note a chart note plays: a tone of the chord under it, low for
  // F and high for J, moving through the chord as the lane repeats.
  Music.prototype.chartPitch = function (lane, t, step, voice) {
    var ch = this.chordAt(t);
    var v = VOICES[voice] || VOICES.foe;
    var m = lane === 'L' ? ch[step % 2 === 0 ? 0 : 2] : [ch[1], ch[2], ch[0] + 12][step % 3];
    return m + 12 + v.oct;
  };

  // One chart note, played by the song itself at its exact time t: kick and
  // bass for the left lane, snare for the right, and the tune on the
  // character's instrument. A long note rings for its `hold` seconds. It
  // goes to the music, not the effects, and is queued ahead so it stays on
  // the beat even if the page stutters. Returns the note's own output, for
  // dropNote.
  Music.prototype.songNote = function (lane, t, step, voice, hold) {
    if (!this.ctx || t < this.ctx.currentTime) return null;
    var out = this.ctx.createGain();
    out.connect(this.chartBus);
    if (lane === 'L') {
      this.kick(t, 0.9, out);
      this.bass(midiToHz(this.chordAt(t)[0] - 24), t, this.secondsPerBeat() * 0.4, out, hold);
    } else {
      this.snare(t, 0.5, out);
    }
    this.lead(midiToHz(this.chartPitch(lane, t, step, voice)), t, voice, hold, out);
    return out;
  };

  // Take a queued note back out of the song (its attacker fell).
  Music.prototype.dropNote = function (out) { if (out) out.disconnect(); };

  Music.prototype.lead = function (hz, t, voice, hold, bus) {
    var v = VOICES[voice] || VOICES.foe;
    var o = this.ctx.createOscillator();
    o.type = v.type;
    o.frequency.value = hz;
    var out = this.env(bus, t, v.vol * LEAD_GAIN, v.decay, hold);
    if (v.filter) {
      var f = this.ctx.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = v.filter;
      o.connect(f); f.connect(out);
    } else {
      o.connect(out);
    }
    o.start(t); o.stop(t + Math.max(v.decay, (hold || 0) + HOLD_TAIL) + 0.02);
  };

  // A press that hits no note: a soft tap, unlike any sound of the song, so
  // it can't be taken for a beat.
  Music.prototype.strayTap = function () {
    if (!this.ctx) return;
    this.noiseHit(this.ctx.currentTime, 0.12, 0.03, 'bandpass', 900, this.sfxBus);
  };

  // A wrong press (a fake, or a long note let go early) thuds. Hits make no
  // sound: the song already plays the note on the beat, and a sound at the
  // key press would reach the speakers late by the device's output delay.
  Music.prototype.wrongSound = function () {
    if (!this.ctx) return;
    this.noiseHit(this.ctx.currentTime + 0.01, 0.35, 0.18, 'lowpass', 500, this.sfxBus);
  };

  Music.prototype.suspend = function () { if (this.ctx) return this.ctx.suspend(); };
  Music.prototype.resume = function () { if (this.ctx) return this.ctx.resume(); };

  Music.SOUND_DELAY = SOUND_DELAY;
  root.Music = Music;
  root.SONG_COUNT = SONGS.length;
})(this);
