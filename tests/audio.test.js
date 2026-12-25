'use strict';
// Runs js/audio.js against a tiny fake AudioContext to check the scheduler
// and the clock conversion without a browser.
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('node:fs');
var path = require('node:path');
var vm = require('node:vm');

function param() {
  return { value: 0, setValueAtTime: function () {}, exponentialRampToValueAtTime: function () {} };
}
function node(extra) {
  var n = { connect: function (to) { n.to = to; }, disconnect: function () { n.to = null; }, frequency: param(), gain: param(), type: '' };
  for (var k in extra) n[k] = extra[k];
  return n;
}

function FakeContext() {
  var self = this;
  this.currentTime = 0;
  this.state = 'running';
  this.sampleRate = 8000;
  this.destination = node();
  this.outputLatency = 0.02;
  this.started = []; // {kind, time}
  function src(kind) {
    var n = node({ stop: function () {} });
    n.start = function (t) { self.started.push({ kind: kind, time: t, node: n }); };
    return n;
  }
  this.createGain = function () { return node(); };
  this.createDynamicsCompressor = function () { return node(); };
  this.createBiquadFilter = function () { return node(); };
  this.createOscillator = function () { return src('osc'); };
  this.createBufferSource = function () { return src('noise'); };
  this.createBuffer = function (ch, len) { return { getChannelData: function () { return new Float32Array(len); } }; };
  this.resume = function () { self.state = 'running'; };
  this.suspend = function () { self.state = 'suspended'; };
}

function load(perfNow) {
  var sandbox = {
    AudioContext: FakeContext,
    performance: { now: function () { return perfNow.value; } },
    setInterval: function () { return 1; },
    clearInterval: function () {},
    Math: Math, Float32Array: Float32Array
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/audio.js'), 'utf8'), sandbox);
  return sandbox;
}

test('scheduler fills the lookahead with steps on the beat grid', function () {
  var perf = { value: 0 };
  var sb = load(perf);
  var m = new sb.Music();
  m.init();
  m.start(120, 0); // 16th = 0.125 s
  var origin = m.origin;
  assert.ok(Math.abs(origin - 0.12) < 1e-9);
  // Lookahead is 0.15 s from time 0, so only step 0 is due.
  assert.equal(m.step, 1);
  m.ctx.currentTime = 0.9;
  m.schedule();
  // Steps up to time 1.05: origin + k*0.125 < 1.05 -> k <= 7
  assert.equal(m.step, 8);
  // Every sound starts exactly on a 16th-note grid point.
  m.ctx.started.forEach(function (s) {
    var k = (s.time - origin) / 0.125;
    assert.ok(Math.abs(k - Math.round(k)) < 1e-6, 'off-grid at ' + s.time);
  });
});

test('scheduler waits while the context is suspended', function () {
  var sb = load({ value: 0 });
  var m = new sb.Music();
  m.init();
  m.start(100, 1);
  var before = m.step;
  m.ctx.suspend();
  m.ctx.currentTime = 5;
  m.schedule();
  assert.equal(m.step, before);
});

test('perfToContext uses getOutputTimestamp when it is available', function () {
  var perf = { value: 10000 };
  var sb = load(perf);
  var m = new sb.Music();
  m.init();
  m.ctx.currentTime = 3.12;
  m.ctx.getOutputTimestamp = function () { return { contextTime: 3.0, performanceTime: 9900 }; };
  // 100 ms after the timestamp -> 3.1 s on the context clock, less the
  // 10 ms a sound takes to rise
  assert.ok(Math.abs(m.perfToContext(10000) - 3.09) < 1e-9);
  assert.ok(Math.abs(m.audibleTime() - 3.09) < 1e-9);
});

test('perfToContext falls back to currentTime minus output latency', function () {
  var perf = { value: 5000 };
  var sb = load(perf);
  var m = new sb.Music();
  m.init();
  m.ctx.currentTime = 2.0;
  // event happened 50 ms ago
  assert.ok(Math.abs(m.perfToContext(4950) - (2.0 - 0.02 - 0.01 - 0.05)) < 1e-9);
});

test('the clock stands still while suspended', function () {
  var perf = { value: 10000 };
  var sb = load(perf);
  var m = new sb.Music();
  m.init();
  m.ctx.currentTime = 4.0;
  m.ctx.getOutputTimestamp = function () { return { contextTime: 3.98, performanceTime: 9000 }; };
  m.ctx.suspend();
  var a = m.audibleTime();
  perf.value = 20000;
  assert.equal(m.audibleTime(), a);
  assert.ok(Math.abs(a - 3.97) < 1e-9);
});

test('a stale output timestamp is ignored', function () {
  var perf = { value: 60000 };
  var sb = load(perf);
  var m = new sb.Music();
  m.init();
  m.ctx.currentTime = 4.0;
  // Timestamp from before a long pause: would put the clock ~56 s ahead.
  m.ctx.getOutputTimestamp = function () { return { contextTime: 3.9, performanceTime: 4000 }; };
  assert.ok(Math.abs(m.audibleTime() - (4.0 - 0.02 - 0.01)) < 1e-9);
});

test('steps whose time has passed are dropped, not played late', function () {
  var sb = load({ value: 0 });
  var m = new sb.Music();
  m.init();
  m.start(120, 0);
  m.ctx.started.length = 0;
  m.ctx.currentTime = 2.0; // the page stalled for two seconds
  m.schedule();
  assert.ok(m.ctx.started.length > 0);
  m.ctx.started.forEach(function (s) { assert.ok(s.time >= 1.99, 'late sound at ' + s.time); });
});

// Follows a sound to the bus it ends up on.
function busOf(m, n) { while (n && n !== m.musicBus && n !== m.sfxBus) n = n.to; return n === m.musicBus ? 'music' : n === m.sfxBus ? 'effects' : null; }

// Notes for playTune: beats after bar `bar` of the song.
function chart(m, bar, list) {
  var spb = 60 / m.bpm;
  return list.map(function (x) {
    return { lane: x[1], time: m.origin + (bar * 4 + x[0]) * spb, hold: (x[2] || 0) * spb, voice: x[3] || 'reed' };
  });
}

test('the song plays a chart note at its exact time, on the music volume, and never in the past', function () {
  var sb = load({ value: 0 });
  var m = new sb.Music();
  m.init();
  m.start(120, 0);
  m.ctx.currentTime = 1.5;
  m.ctx.started.length = 0;
  var notes = chart(m, 1, [[-2, 'L'], [0, 'L'], [0.5, 'R'], [1, 'L', 1, 'golem']]);
  var outs = m.playTune(notes);
  assert.equal(outs[0], null); // already past
  notes.slice(1).forEach(function (n) {
    var at = m.ctx.started.filter(function (s) { return s.time === n.time; });
    assert.ok(at.length >= 1, 'silent note at ' + n.time);
    at.forEach(function (s) { assert.equal(busOf(m, s.node), 'music'); assert.equal(s.kind, 'osc'); }); // a tune, no drum
  });
  assert.equal(m.ctx.started.filter(function (s) { return s.time < 1.5; }).length, 0);
  // A dropped note is no longer heard; the others are.
  m.dropNote(outs[1]);
  m.ctx.started.forEach(function (s) { assert.equal(busOf(m, s.node), s.time === notes[1].time ? null : 'music'); });
});

function pitchClass(hz) { return ((Math.round(69 + 12 * Math.log2(hz / 440)) % 12) + 12) % 12; }

test('count-in ticks use the chord playing now, in every song', function () {
  for (var song = 0; song < 6; song++) {
    var sb = load({ value: 0 });
    var m = new sb.Music();
    m.init();
    m.start(100, song);
    for (var bar = 0; bar < 4; bar++) {
      var t = m.origin + bar * 2.4 + 0.3; // inside each bar of the progression
      m.ctx.currentTime = t;
      m.ctx.started.length = 0;
      m.tick(t + 0.1, true);
      m.tick(t + 0.2, false);
      var chord = m.chordAt(t).map(function (n) { return ((n % 12) + 12) % 12; });
      var oscs = m.ctx.started.filter(function (x) { return x.kind === 'osc'; });
      assert.equal(oscs.length, 2);
      oscs.forEach(function (x) {
        assert.ok(chord.indexOf(pitchClass(x.node.frequency.value)) >= 0, 'song ' + song + ' bar ' + bar + ': ' + x.node.frequency.value + ' Hz');
      });
    }
  }
});

test('the sounds of a press have no pitch and are effects, not music', function () {
  var sb = load({ value: 0 });
  var m = new sb.Music();
  m.init();
  m.strayTap();
  m.wrongSound();
  assert.equal(m.ctx.started.length, 2);
  m.ctx.started.forEach(function (x) { assert.equal(x.kind, 'noise'); assert.equal(busOf(m, x.node), 'effects'); });
});

// Everything the song plays in `bars` bars from bar `bar`, as "step kind type Hz".
function played(m, bar, bars, keep) {
  m.ctx.started.length = 0;
  for (var s = bar * 16; s < (bar + bars) * 16; s++) m.playStep(s, m.stepTime(s));
  return m.ctx.started.filter(keep || function () { return true; }).map(function (x) {
    var step = Math.round((x.time - m.origin) / (60 / m.bpm / 4)) - bar * 16;
    return step + ' ' + x.kind + ' ' + x.node.type + ' ' + Math.round(x.node.frequency.value) + (x.kind === 'noise' ? ' ' + x.node.to.type + ' ' + x.node.to.frequency.value : '');
  });
}

test('the song goes on through a phrase: the same drums, bass and chords as without one', function () {
  for (var song = 0; song < 6; song++) {
    ['basic', 'skill1', 'skill2', 'ult', 'foe'].forEach(function (slot) {
      var sb = load({ value: 0 });
      var m = new sb.Music();
      m.init();
      m.start(120, song);
      // Bars 5 to 8 of the song, first with the melody resting (it is the only thing a phrase replaces).
      m.playMelody = function () {};
      m.partAt = function () { return null; };
      var loop = played(m, 4, 3);
      delete m.partAt;
      m.playPart(slot, m.origin + 4 * 2, 3, slot === 'skill2' || slot === 'ult');
      var phrase = played(m, 4, 3);
      assert.ok(loop.length > 60);
      loop.forEach(function (x) {
        var i = phrase.indexOf(x);
        assert.ok(i >= 0, 'song ' + song + ' ' + slot + ' loses ' + x);
        phrase.splice(i, 1);
      });
      // What is left over is the slot's lift.
      if (slot === 'basic' || slot === 'foe') assert.equal(phrase.length, 0);
      else assert.ok(phrase.length >= 12, slot + ' adds its lift');
    });
  }
});

test('all songs share one basic beat: kick on 1 and 3, snare on 2 and 4, hats on the eighths', function () {
  for (var song = 0; song < 6; song++) {
    var sb = load({ value: 0 });
    var m = new sb.Music();
    m.init();
    m.start(100, song);
    var bar = played(m, 0, 1);
    function has(step, what) { return bar.some(function (x) { return x.indexOf(step + ' ' + what) === 0; }); }
    [0, 8].forEach(function (s) { assert.equal(m.song.kick[s], 'x'); });
    [4, 12].forEach(function (s) { assert.ok(has(s, 'noise  0 highpass 1400'), 'snare at ' + s); });
    for (var s = 0; s < 16; s += 2) assert.ok(bar.some(function (x) { return x.indexOf(s + ' noise') === 0 && x.indexOf('7000') > 0; }), 'hat at ' + s);
    // Nothing the song itself plays falls between the eighths.
    ['kick', 'bass', 'comp'].forEach(function (k) {
      assert.equal(m.song[k].length, 16);
      for (var i = 1; i < 16; i += 2) assert.equal(m.song[k][i], '.', 'song ' + song + ' ' + k);
    });
  }
});

test('the band\'s melody rests while the player plays it, and for the bar of the count-in', function () {
  var sb = load({ value: 0 });
  var m = new sb.Music();
  m.init();
  m.start(120, 0);
  var bars = [], lead = m.lead;
  m.lead = function (midi, t, len, voice) { bars.push(Math.floor((t - m.origin) / 2 + 1e-6)); assert.equal(voice, 'song'); };
  m.playPart('basic', m.origin + 2 * 2, 1); // the third bar
  played(m, 0, 16);
  m.lead = lead;
  function has(b) { return bars.indexOf(b) >= 0; }
  assert.deepEqual([0, 1, 2, 3].map(has), [true, false, false, true]);
  assert.deepEqual([4, 5, 6, 7].map(has), [false, false, false, false]); // rested every other time
  assert.deepEqual([8, 9, 10, 11].map(has), [true, true, true, true]);
});

test('the melody of every song sits on its chords on the beats, and in its key between them', function () {
  for (var song = 0; song < 6; song++) {
    var sb = load({ value: 0 });
    var m = new sb.Music();
    m.init();
    m.start(100, song);
    for (var step = 0; step < 64; step += 2) {
      var n = m.hookAt(step);
      if (n === null) continue;
      var pc = (n - m.song.root + 120) % 12;
      var chord = m.song.chords[Math.floor(step / 16)].map(function (c) { return (c + 120) % 12; });
      if (step % 4 === 0) assert.ok(chord.indexOf(pc) >= 0, 'song ' + song + ' step ' + step);
      else assert.ok(chord.indexOf(pc) >= 0 || m.song.scale.indexOf(pc) >= 0, 'song ' + song + ' step ' + step);
    }
  }
});

test('a chart plays the song\'s own melody where it has a note, and always fits the chord', function () {
  var C = require('../js/combat.js');
  var own = 0, all = 0;
  for (var song = 0; song < 6; song++) {
    var sb = load({ value: 0 });
    var m = new sb.Music();
    m.init();
    m.start(100, song);
    for (var bar = 0; bar < 4; bar++) {
      C.ROSTER.forEach(function (id) {
        C.SKILL_KEYS.forEach(function (key) {
          var notes = chart(m, bar, C.HEROES[id].skills[key].pattern.slice().sort(function (a, b) { return a.beat - b.beat; }).map(function (p) { return [p.beat, p.lane, p.hold]; }));
          var tune = Array.from(m.tune(notes));
          assert.equal(tune.length, notes.length);
          tune.forEach(function (n, i) {
            var where = 'song ' + song + ' ' + id + ' ' + key + ' note ' + i;
            var step = Math.round((notes[i].time - m.origin) / 0.15);
            var chord = m.chordAt(notes[i].time + 0.001).map(function (c) { return c % 12; });
            assert.ok(n >= m.song.root + 10 && n <= m.song.root + 28, where + ' in range: ' + n);
            if (step % 4 === 0 || notes[i].hold || i === tune.length - 1) assert.ok(chord.indexOf(n % 12) >= 0, where + ' is on the chord');
            else assert.ok(chord.indexOf(n % 12) >= 0 || m.song.scale.indexOf((n - m.song.root + 120) % 12) >= 0, where + ' is in the key');
            all++;
            if (n === m.hookAt(step)) own++;
          });
          assert.deepEqual(Array.from(m.tune(notes)), tune); // the same every time
        });
      });
    }
  }
  assert.ok(own / all > 0.5, 'only ' + Math.round(own / all * 100) + '% of the notes are the song\'s melody');
});

test('between the melody\'s notes the tune goes up for J and down for F', function () {
  var sb = load({ value: 0 });
  var m = new sb.Music();
  m.init();
  m.start(120, 0); // first bar: 4 - 4 7 - 9 7 -
  var up = m.tune(chart(m, 0, [[0, 'L'], [0.5, 'R'], [1, 'L']])), down = m.tune(chart(m, 0, [[0, 'L'], [0.5, 'L'], [1, 'L']]));
  assert.ok(up[1] > up[0]);
  assert.ok(down[1] < down[0]);
  assert.equal(up[2], down[2]);
});

test('each character plays its own instrument, and a held note lasts as long as it is held', function () {
  var sb = load({ value: 0 });
  var m = new sb.Music();
  m.init();
  m.start(120, 0);
  var made = [], env = m.env;
  m.env = function (bus, t, peak, len, sustain) { made.push({ t: t, len: len, sustain: sustain }); return env.apply(m, arguments); };
  // A struck instrument dies away on a tap, and rings on a hold.
  m.playTune(chart(m, 1, [[0, 'L', 0, 'kettle'], [1, 'R', 2, 'kettle']]));
  var tap = made[0], hold = made.filter(function (x) { return x.len === 1; })[0];
  assert.ok(!tap.sustain);
  assert.ok(hold.sustain > 0);
  // A blown one keeps going to the next note, but not for a whole beat.
  made.length = 0;
  m.playTune(chart(m, 2, [[0, 'L', 0, 'reed'], [2, 'R', 0, 'reed']]));
  assert.ok(made[0].sustain > 0 && made[0].len < 0.5 && made[0].len > 0.25);
  // Golem plays an octave lower.
  m.ctx.started.length = 0;
  m.playTune(chart(m, 3, [[0, 'L', 0, 'reed']]));
  var reed = m.ctx.started[0].node.frequency.value;
  m.ctx.started.length = 0;
  m.playTune(chart(m, 3, [[0, 'L', 0, 'golem']]));
  assert.ok(Math.abs(m.ctx.started[0].node.frequency.value - reed / 2) < 0.01);
});
