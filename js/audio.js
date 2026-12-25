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
  var TAIL = 0.05;        // seconds a sustained note takes to stop
  var ROOM = 0.16;        // how much of the tune and chords goes to the reverb

  // The songs, one per wave. Each is a full arrangement that plays from the
  // start of the fight to the end of it, through every skill and every foe
  // turn. They share one basic beat (kick on 1 and 3, snare on 2 and 4, hats
  // on the eighths), so every move's notes fall on it in every song.
  //   root    key note (MIDI); everything else is in semitones above it
  //   scale   the notes of the key
  //   chords  one per bar, in turn
  //   kick    the steps of a 16-step bar with a kick
  //   bass    0 = the chord's root, 5 = its fifth, 8 = its octave
  //   comp    short chords
  //   hook    the melody: eighths, one line per chord ("-" = keep ringing).
  //           On the beats it always sits on a note of the chord.
  var MAJOR = [0, 2, 4, 5, 7, 9, 11], MINOR = [0, 2, 3, 5, 7, 8, 10];
  var SONGS = [
    { // A major: a parade march
      root: 57, scale: MAJOR, chords: [[0, 4, 7], [-3, 0, 4], [-7, -3, 0], [-5, -1, 2]],
      kick: 'x.......x.x.....', bass: '0...5...0...5...', comp: '..x...x...x...x.',
      hook: ['4 - 4 7 - 9 7 -', '9 - 9 7 - 4 0 -', '5 - 5 9 - 12 9 -', '7 - 7 11 - 14 11 -']
    },
    { // G major: easy and bouncing
      root: 55, scale: MAJOR, chords: [[0, 4, 7], [5, 9, 12], [-3, 0, 4], [-5, -1, 2]],
      kick: 'x.....x.x.......', bass: '0.....0.5...0...', comp: 'x.....x.....x...',
      hook: ['7 - 4 - 0 4 7 -', '9 - 5 - 9 12 9 -', '9 - 12 - 9 7 4 -', '7 - 11 - 14 11 7 -']
    },
    { // F major: a dance beat, a kick on every beat and an octave bass
      root: 53, scale: MAJOR, chords: [[-3, 0, 4], [-7, -3, 0], [0, 4, 7], [-5, -1, 2]],
      kick: 'x...x...x...x...', bass: '0.8.0.8.0.8.0.8.', comp: '..x...x...x...x.',
      hook: ['12 - - 11 12 - 9 -', '9 - - 7 9 - 5 -', '7 - - 5 7 - 12 -', '11 - - 9 11 - 14 -']
    },
    { // E minor: night street
      root: 52, scale: MINOR, chords: [[0, 3, 7], [-4, 0, 3], [-9, -5, -2], [-2, 2, 5]],
      kick: 'x.......x.x.....', bass: '0.....0.0...5...', comp: 'x.....x...x.....',
      hook: ['7 - 7 10 - 7 3 5', '8 - 8 7 - 3 0 -', '7 - 7 10 - 12 10 7', '5 - 5 7 - 5 2 -']
    },
    { // G minor: the rivals, a chase down the scale
      root: 55, scale: MINOR, chords: [[0, 3, 7], [-2, 2, 5], [-4, 0, 3], [-5, -1, 2]],
      kick: 'x.....x.x.......', bass: '0.0...0.0.0...5.', comp: '....x.......x...',
      hook: ['12 - 7 - 12 10 7 -', '10 - 5 - 10 8 5 -', '8 - 3 - 8 7 3 -', '7 - 2 - 7 11 14 -']
    },
    { // D minor: the boss, a kick on every beat and a running bass
      root: 50, scale: MINOR, chords: [[0, 3, 7], [-4, 0, 3], [-7, -4, 0], [-5, -1, 2]],
      kick: 'x...x...x...x...', bass: '0.0.0.0.0.0.0.8.', comp: 'x.....x.....x...',
      hook: ['0 0 - 3 - 2 0 -', '8 8 - 7 - 5 3 -', '5 5 - 8 - 7 5 -', '11 11 - 14 - 12 11 -']
    }
  ];
  SONGS.forEach(function (song) {
    song.hook = song.hook.map(function (bar) {
      return bar.split(' ').map(function (n) { return n === '-' ? null : Number(n); });
    });
  });
  var ARP = [0, 1, 2, 1, 0, 2, 1, 2]; // rests the melody every other time around

  function midiToHz(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  // Move a note by octaves into the 12 semitones from `low` up.
  function fold(m, low) { return low + (((m - low) % 12) + 12) % 12; }

  // The instrument each character plays the melody on.
  //   filter   softens a bright wave (Hz)
  //   sustain  a blown or bowed note that lasts until the next one, at this
  //            part of its loudness; without it the note is struck and dies
  //            away over `decay` seconds
  //   bell     a short, higher partial at the start of a struck note
  //   detune   a second, slightly mistuned voice (cents), for warmth
  var VOICES = {
    kettle: { type: 'triangle', vol: 0.45, decay: 0.45, bell: 3 },
    reed: { type: 'square', vol: 0.13, filter: 1500, sustain: 0.7 },
    chime: { type: 'sine', vol: 0.26, decay: 0.9, bell: 4 },
    brio: { type: 'sawtooth', vol: 0.19, filter: 2400, sustain: 0.6, detune: 8 },
    tamba: { type: 'triangle', vol: 0.44, decay: 0.3, bell: 4 },
    mira: { type: 'sawtooth', vol: 0.16, filter: 1700, sustain: 0.7, detune: 6 },
    aria: { type: 'triangle', vol: 0.16, sustain: 0.8, detune: 7 },
    baton: { type: 'triangle', vol: 0.34, decay: 0.55, bell: 2 },
    moth: { type: 'sine', vol: 0.14, sustain: 0.7, detune: 6 },
    slug: { type: 'square', vol: 0.28, filter: 1600, decay: 0.3 },
    wisp: { type: 'sine', vol: 0.28, decay: 0.5, bell: 3 },
    golem: { type: 'sawtooth', vol: 0.2, filter: 1000, sustain: 0.7, detune: 8, oct: -12 },
    foe: { type: 'square', vol: 0.12, filter: 1100, sustain: 0.5, detune: 9 },
    // The band behind you, playing the melody while you choose.
    song: { type: 'triangle', vol: 0.12, sustain: 0.5, detune: 5 }
  };

  // What a phrase adds on top of the song, by skill slot. It never takes
  // anything away: drums, bass and chords go on just as before.
  var LIFTS = {
    basic: {},
    skill1: { open: true },                          // open hats between the beats
    skill2: { open: true },
    ult: { open: true, crash: true, wide: true },    // and a crash and higher chords
    foe: {}
  };

  function Music() {
    this.ctx = null;
    this.master = null;
    this.musicBus = null;
    this.sfxBus = null;
    this.bandBus = null;  // the band's chords and melody, with some reverb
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
    this.room = null; // reverb for the tune and the chords, if the browser has one
    this.parts = []; // phrases: { step0, steps, slot, quick } on the step grid
  }

  // Must be called from a click or key press (browsers block audio before that).
  Music.prototype.init = function () {
    if (this.ctx) {
      if (this.ctx.state !== 'running') this.ctx.resume();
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
    this.makeRoom();
    this.bandBus = this.wetBus();
    this.silence();
    this.applyLevels();
    // One second of white noise, reused by drums.
    var len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = this.noise.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  };

  // A small hall: noise that dies away in a second, as the echo of a click.
  Music.prototype.makeRoom = function () {
    var ctx = this.ctx;
    if (!ctx.createConvolver) return;
    var len = Math.round(ctx.sampleRate * 1.0);
    var echo = ctx.createBuffer(2, len, ctx.sampleRate);
    for (var c = 0; c < 2; c++) {
      var d = echo.getChannelData(c), soft = 0;
      for (var i = 0; i < len; i++) {
        soft += ((Math.random() * 2 - 1) - soft) * 0.35; // dull, like a real room
        d[i] = soft * Math.exp(-6 * i / len);
      }
    }
    var hall = ctx.createConvolver();
    hall.buffer = echo;
    this.room = ctx.createGain();
    this.room.gain.value = ROOM;
    this.room.connect(hall);
    hall.connect(this.musicBus);
  };

  // An output that goes to the music, and a little of it to the hall.
  Music.prototype.wetBus = function () {
    var g = this.ctx.createGain();
    if (this.room) g.connect(this.room);
    g.connect(this.musicBus);
    return g;
  };

  // Music and sound effects (count-in ticks, wrong presses) each 0..1,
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
    this.chartBus = this.wetBus();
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

  // The phrase going on at a step, if any.
  Music.prototype.partAt = function (step) {
    for (var i = 0; i < this.parts.length; i++) {
      var p = this.parts[i];
      if (step >= p.step0 && step < p.step0 + p.steps) return p;
    }
    return null;
  };

  // A phrase takes the melody for `bars` bars from time `from` (a bar line):
  // the band's own melody rests, the player's notes are the melody
  // (playTune), and the slot's lift comes on top. The song goes on under it.
  // `quick`: the chart has sixteenths, so the hats double up under them.
  Music.prototype.playPart = function (slot, from, bars, quick) {
    var step0 = Math.round((from - this.origin) / (this.secondsPerBeat() / 4));
    var keep = this.step - 64;
    this.parts = this.parts.filter(function (p) { return p.step0 + p.steps > keep && p.step0 < step0; });
    // A new phrase cuts short any still running at its start.
    this.parts.forEach(function (p) { p.steps = Math.min(p.steps, step0 - p.step0); });
    this.parts.push({ step0: step0, steps: bars * 16, slot: slot, quick: !!quick });
  };

  // The song's bar at a step, counted from its start.
  function barOf(step) { return Math.max(0, Math.floor(step / 16)); }

  // The chord at a step, as MIDI notes (root position).
  Music.prototype.chordOfStep = function (step) {
    var song = this.song;
    return song.chords[barOf(step) % song.chords.length].map(function (c) { return song.root + c; });
  };

  // The melody at a step: the note that starts there or, with `ringing`, the
  // one still sounding. MIDI, or null.
  Music.prototype.hookAt = function (step, ringing) {
    var bar = this.song.hook[barOf(step) % this.song.hook.length];
    var i = Math.floor((step % 16) / 2);
    if (!ringing && step % 2) return null;
    while (ringing && bar[i] === null && i > 0) i--;
    return bar[i] === null ? null : this.song.root + 12 + bar[i];
  };

  // One 16th-note step of the song.
  Music.prototype.playStep = function (step, t) {
    var part = this.partAt(step);
    var s = step % 16;
    var song = this.song, spb = this.secondsPerBeat();
    var chord = this.chordOfStep(step);

    // The groove: always there, the same in a phrase as out of it.
    if (song.kick[s] === 'x') this.kick(t, 0.9);
    if (s === 4 || s === 12) this.snare(t, 0.5);
    if (s % 2 === 0) this.hat(t, s % 4 === 2 ? 0.16 : 0.1);
    if (song.bass[s] !== '.') {
      var next = s + 1;
      while (next < 16 && song.bass[next] === '.') next++;
      this.bass(midiToHz(fold(chord[0], 33) + { 0: 0, 5: 7, 8: 12 }[song.bass[s]]), t, Math.min(4, next - s) * spb / 4 * 0.85);
    }
    var voicing = chord.map(function (m) { return fold(m, 57); });
    if (song.comp[s] === 'x') this.stab(voicing, t);
    if (s === 0) this.pad(voicing, t, spb * 3.8);

    if (part) { this.playLift(part, step, t, voicing); return; }
    this.playMelody(step, t, chord);
    // A small drum fill leads into every fifth bar, and into a phrase.
    if (s >= 14 && (barOf(step) % 4 === 3 || this.partAt(step - s + 16))) this.snare(t, s === 14 ? 0.16 : 0.24);
  };

  // While you choose, the band plays the melody, then rests it for as long
  // so it doesn't wear out. It also makes room for the count-in.
  Music.prototype.playMelody = function (step, t, chord) {
    if (step % 2 || this.partAt(step - step % 16 + 16)) return;
    var bar = barOf(step), bars = this.song.hook.length, sixteenth = this.secondsPerBeat() / 4;
    if (Math.floor(bar / bars) % 2) {
      this.pluck(midiToHz(fold(chord[ARP[(step % 16) / 2]], 69)), t, 0.06);
      return;
    }
    var m = this.hookAt(step);
    if (m === null) return;
    var end = step + 2;
    while (end % 16 && this.hookAt(end) === null) end += 2;
    this.lead(m, t, (end - step) * sixteenth * 0.9, 'song', this.bandBus);
  };

  Music.prototype.playLift = function (part, step, t, voicing) {
    var lift = LIFTS[part.slot] || LIFTS.basic, s = step % 16;
    if (lift.crash && step === part.step0) this.noiseHit(t, 0.2, 1.4, 'highpass', 5000);
    if (lift.open && s % 4 === 2) this.noiseHit(t, 0.08, 0.14, 'highpass', 6000);
    if (part.quick && s % 2) this.hat(t, 0.07);
    if (lift.wide && s === 0) this.pad(voicing.map(function (m) { return m + 12; }), t, this.secondsPerBeat() * 3.8);
  };

  // ---- The player's melody ----------------------------------------------------

  // The pitches (MIDI) a chart plays, for notes { lane, time, hold } in time
  // order. Where the song's melody has a note, the chart plays that note, so
  // a skill sounds like the song. Where it has none, the tune moves on from
  // the note before: up for J, down for F. On a beat, on a long note and at
  // the end it lands on a note of the chord.
  Music.prototype.tune = function (notes) {
    var self = this, song = this.song, sixteenth = this.secondsPerBeat() / 4;
    var low = song.root + 10, high = song.root + 28, last = null;
    return notes.map(function (n, i) {
      var step = Math.max(0, Math.round((n.time - self.origin) / sixteenth));
      var chord = song.chords[barOf(step) % song.chords.length].map(function (c) { return ((c % 12) + 12) % 12; });
      function inChord(m) { return chord.indexOf((((m - song.root) % 12) + 12) % 12) >= 0; }
      // A note of the key a semitone from the chord would grate against it.
      function fits(m) { return inChord(m) || (song.scale.indexOf((((m - song.root) % 12) + 12) % 12) >= 0 && !inChord(m - 1) && !inChord(m + 1)); }
      var ok = step % 4 === 0 || n.hold || i === notes.length - 1 ? inChord : fits;
      var m = self.hookAt(step);
      if (m === null || !ok(m)) {
        var from = m !== null ? m : last !== null ? last : self.hookAt(step, true);
        var up = n.lane === 'R' ? 1 : -1;
        m = null;
        for (var d = 1; d <= 12 && m === null; d++) {
          if (ok(from + d * up) && from + d * up >= low && from + d * up <= high) m = from + d * up;
        }
        for (d = 1; d <= 12 && m === null; d++) {
          if (ok(from - d * up) && from - d * up >= low && from - d * up <= high) m = from - d * up;
        }
      }
      last = m;
      return m;
    });
  };

  // Queue a whole phrase as the song's melody, each note at its exact time:
  // notes are { lane, time, hold (seconds, 0 = tap), voice }, in time order.
  // They go to the music, not the effects, and are queued ahead so they stay
  // on the beat even if the page stutters. Returns each note's own output,
  // for dropNote (null for one already past).
  Music.prototype.playTune = function (notes) {
    if (!this.ctx) return notes.map(function () { return null; });
    var self = this, pitches = this.tune(notes), beat = this.secondsPerBeat();
    return notes.map(function (n, i) {
      if (n.time < self.ctx.currentTime) return null;
      var out = self.ctx.createGain();
      out.connect(self.chartBus);
      // A tap rings until the next note, but never long enough to be taken
      // for a held one.
      var gap = i + 1 < notes.length ? notes[i + 1].time - n.time : beat;
      self.lead(pitches[i], n.time, n.hold || Math.min(gap, beat * 0.75) * 0.9, n.voice, out, n.hold > 0);
      return out;
    });
  };

  // Take a queued note back out of the song (its attacker fell).
  Music.prototype.dropNote = function (out) { if (out) out.disconnect(); };

  // ---- Instruments ------------------------------------------------------------

  // A struck sound dies away over `len` seconds. With `sustain` it keeps that
  // part of its loudness for `len` and then stops: you hear where it ends.
  Music.prototype.env = function (bus, t, peak, len, sustain) {
    var g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    if (sustain) {
      g.gain.exponentialRampToValueAtTime(peak * sustain, t + Math.min(0.09, len / 2));
      g.gain.exponentialRampToValueAtTime(peak * sustain * 0.8, t + len);
    }
    g.gain.exponentialRampToValueAtTime(0.0001, t + len + (sustain ? TAIL : 0));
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
    f.connect(this.env(this.musicBus, t, 0.34, len, 0.6));
    o.start(t); o.stop(t + len + TAIL + 0.02);
  };

  // A melody note on a character's instrument, `len` seconds long. A held
  // one sustains on every instrument.
  Music.prototype.lead = function (midi, t, len, voice, bus, held) {
    var v = VOICES[voice] || VOICES.foe;
    var hz = midiToHz(midi + (v.oct || 0));
    var sustain = held ? v.sustain || 0.5 : v.sustain;
    if (!sustain) len = v.decay;
    var out = this.env(bus, t, v.vol, len, sustain);
    var to = out;
    if (v.filter) {
      to = this.ctx.createBiquadFilter();
      to.type = 'lowpass'; to.frequency.value = v.filter;
      to.connect(out);
    }
    var end = t + len + TAIL + 0.02;
    (v.detune ? [0, v.detune] : [0]).forEach(function (cents) {
      var o = this.ctx.createOscillator();
      o.type = v.type;
      o.frequency.value = hz * Math.pow(2, cents / 1200);
      o.connect(to);
      o.start(t); o.stop(end);
    }, this);
    if (v.bell) this.tone(hz * v.bell, t, v.vol * 0.25, 0.12, 'sine', bus);
  };

  Music.prototype.pluck = function (hz, t, vol) {
    this.tone(hz, t, vol, 0.25, 'triangle', this.bandBus);
  };

  // A short chord.
  Music.prototype.stab = function (midis, t) {
    midis.forEach(function (m) { this.tone(midiToHz(m), t, 0.07, 0.2, 'triangle', this.bandBus); }, this);
  };

  // A long soft chord under everything.
  Music.prototype.pad = function (midis, t, len) {
    var self = this;
    midis.forEach(function (m) {
      var o = self.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = midiToHz(m);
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
    if (!this.playing) return this.song.chords[0].map(function (c) { return this.song.root + c; }, this);
    var step = Math.floor((t - this.origin) / (this.secondsPerBeat() / 4) + 1e-6);
    return this.chordOfStep(Math.max(0, step));
  };

  // Count-in tick before a phrase, scheduled at time t: the chord's root,
  // two octaves up, so it sits in the song's key.
  Music.prototype.tick = function (t, accent) {
    var root = this.chordAt(t)[0];
    this.tone(midiToHz(root + (accent ? 36 : 24)), t, 0.3, 0.07, 'triangle', this.countBus);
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
  Music.SONGS = SONGS;
  root.Music = Music;
})(this);
