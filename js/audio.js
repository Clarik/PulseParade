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

  function Music() {
    this.ctx = null;
    this.master = null;
    this.musicBus = null;
    this.sfxBus = null;
    this.noise = null;
    this.timer = null;
    this.playing = false;
    this.bpm = 100;
    this.origin = 0;
    this.step = 0;
    this.song = SONGS[0];
    this.volume = 0.8;
    this.lead = null; // { from, to }: a chart plays the melody, the arpeggio rests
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
    this.master.gain.value = this.volume;
    this.master.connect(comp);
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0.55;
    this.musicBus.connect(this.master);
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 0.9;
    this.sfxBus.connect(this.master);
    // One second of white noise, reused by drums.
    var len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = this.noise.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  };

  Music.prototype.setVolume = function (v) {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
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
    var latency = ctx.outputLatency || ctx.baseLatency || 0;
    // While paused the clock stands still.
    if (ctx.state !== 'running') return ctx.currentTime - latency;
    var fallback = ctx.currentTime - latency - (performance.now() - perfMs) / 1000;
    if (ctx.getOutputTimestamp) {
      var ts = ctx.getOutputTimestamp();
      if (ts && ts.performanceTime > 0) {
        var t = ts.contextTime + (perfMs - ts.performanceTime) / 1000;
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
    this.lead = null;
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

  // One 16th-note step of the groove.
  Music.prototype.playStep = function (step, t) {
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
    var leading = this.lead && t >= this.lead.from && t <= this.lead.to;
    if (s % 2 === 0 && !leading) {
      var n = chord[arp[(s / 2) % arp.length]];
      this.pluck(midiToHz(root + 12 + n), t, 0.06);
    }
    if (s === 0) this.pad(chord.map(function (c) { return midiToHz(root + c); }), t, this.secondsPerBeat() * 3.8);
  };

  // ---- Instruments ------------------------------------------------------------

  Music.prototype.env = function (bus, t, peak, decay) {
    var g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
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

  Music.prototype.bass = function (hz, t, len) {
    var o = this.ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = hz;
    var f = this.ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 420;
    o.connect(f);
    f.connect(this.env(this.musicBus, t, 0.32, len));
    o.start(t); o.stop(t + len + 0.02);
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

  // The chord the music plays at time t, as MIDI notes (root position).
  Music.prototype.chordAt = function (t) {
    var bar = Math.floor((t - this.origin) / (this.secondsPerBeat() * 4) + 1e-6);
    if (!this.playing || bar < 0) bar = 0;
    var song = this.song;
    return song.chords[bar % song.chords.length].map(function (c) { return song.root + c; });
  };

  // Count-in tick before a phrase, scheduled at time t: the chord's root,
  // two octaves up, so it sits in the song's key.
  Music.prototype.tick = function (t, accent) {
    var root = this.chordAt(t)[0];
    this.tone(midiToHz(root + (accent ? 36 : 24)), t, 0.2, 0.05, 'square', this.sfxBus);
  };

  // The drum part of a chart note, scheduled ahead at its exact time t on
  // the music clock, so a phrase always plays in time with the music.
  // Left lane: a low tom. Right lane: a high rim click.
  Music.prototype.chartHit = function (lane, t) {
    if (!this.ctx || t < this.ctx.currentTime) return;
    if (lane === 'L') {
      var o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(200, t);
      o.frequency.exponentialRampToValueAtTime(110, t + 0.14);
      o.connect(this.env(this.sfxBus, t, 0.4, 0.2));
      o.start(t); o.stop(t + 0.22);
    } else {
      // No pitch: a fixed tone here clashed with the key of most songs.
      this.noiseHit(t, 0.3, 0.07, 'bandpass', 2600, this.sfxBus);
    }
  };

  // While a phrase plays (from..to on the music clock), its chart is the
  // melody: the background arpeggio rests so the two never cross.
  Music.prototype.setLead = function (from, to) {
    this.lead = { from: from, to: to };
  };

  // The MIDI note a chart note plays: a tone of the chord under it, low for
  // F and high for J, moving through the chord as the lane repeats.
  Music.prototype.chartPitch = function (lane, t, step, voice) {
    var ch = this.chordAt(t);
    var v = VOICES[voice] || VOICES.foe;
    var m = lane === 'L' ? ch[step % 2 === 0 ? 0 : 2] : [ch[1], ch[2], ch[0] + 12][step % 3];
    return m + 12 + v.oct;
  };

  // One chart note at its exact time t: the drum, plus the character's
  // instrument on a chord tone (held for `hold` seconds on hold notes).
  Music.prototype.chartNote = function (lane, t, step, voice, hold) {
    if (!this.ctx || t < this.ctx.currentTime) return;
    this.chartHit(lane, t);
    var v = VOICES[voice] || VOICES.foe;
    var len = Math.max(v.decay, hold || 0);
    var o = this.ctx.createOscillator();
    o.type = v.type;
    o.frequency.value = midiToHz(this.chartPitch(lane, t, step, voice));
    var out = this.env(this.sfxBus, t, v.vol, len);
    if (v.filter) {
      var f = this.ctx.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = v.filter;
      o.connect(f); f.connect(out);
    } else {
      o.connect(out);
    }
    o.start(t); o.stop(t + len + 0.02);
  };

  // Drum sound for a lane press, right now (only for presses that hit no
  // note: a note's own sound is already scheduled on the beat).
  Music.prototype.laneHit = function (lane) {
    if (!this.ctx) return;
    var t = this.ctx.currentTime;
    if (lane === 'L') this.kick(t, 0.7, this.sfxBus);
    else this.snare(t, 0.45, this.sfxBus);
  };

  // Short chime that rates a note, made from the chord playing right now so
  // it is always in the song's key (blocks an octave lower).
  Music.prototype.gradeSound = function (grade, kind) {
    if (!this.ctx) return;
    var t = this.ctx.currentTime + 0.01;
    var ch = this.chordAt(t);
    var up = kind === 'block' ? 12 : 24;
    if (grade === 'perfect') {
      this.tone(midiToHz(ch[2] + up), t, 0.16, 0.25, 'sine', this.sfxBus);
      this.tone(midiToHz(ch[0] + up + 12), t + 0.04, 0.11, 0.25, 'sine', this.sfxBus);
    } else if (grade === 'great') {
      this.tone(midiToHz(ch[1] + up), t, 0.13, 0.18, 'sine', this.sfxBus);
    } else if (grade === 'good') {
      this.tone(midiToHz(ch[0] + up), t, 0.1, 0.12, 'triangle', this.sfxBus);
    } else {
      this.noiseHit(t, 0.35, 0.18, 'lowpass', 500, this.sfxBus);
    }
  };

  Music.prototype.suspend = function () { if (this.ctx) return this.ctx.suspend(); };
  Music.prototype.resume = function () { if (this.ctx) return this.ctx.resume(); };

  root.Music = Music;
  root.SONG_COUNT = SONGS.length;
})(this);
