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

test('the song plays a chart note at its exact time, on the music volume, and never in the past', function () {
  var sb = load({ value: 0 });
  var m = new sb.Music();
  m.init();
  m.ctx.currentTime = 3;
  m.songNote('L', 3.75, 0, 'reed', 0);
  m.songNote('R', 4.125, 0, 'golem', 0.5);
  var at = m.ctx.started.filter(function (s) { return s.time === 3.75; });
  assert.equal(at.length, 3); // kick, bass, tune
  assert.equal(m.ctx.started.length, 6); // and the snare's two parts with its tune
  m.ctx.started.forEach(function (s) {
    assert.ok(s.time === 3.75 || s.time === 4.125);
    assert.equal(busOf(m, s.node), 'music');
  });
  m.ctx.started.length = 0;
  m.songNote('L', 2.5, 0, 'reed', 0);
  assert.equal(m.ctx.started.length, 0);
});

function pitchClass(hz) { return ((Math.round(69 + 12 * Math.log2(hz / 440)) % 12) + 12) % 12; }

test('count-in ticks use the chord playing now, in every song; hits make no extra note', function () {
  for (var song = 0; song < 5; song++) {
    var sb = load({ value: 0 });
    var m = new sb.Music();
    m.init();
    m.start(100, song);
    for (var bar = 0; bar < 4; bar++) {
      var t = m.origin + bar * 2.4 + 0.3; // inside each bar of the progression
      m.ctx.currentTime = t;
      m.ctx.started.length = 0;
      ['perfect', 'great', 'good'].forEach(function (g) { m.gradeSound(g, 'hit'); m.gradeSound(g, 'block'); });
      assert.equal(m.ctx.started.length, 0, 'a hit plays nothing at the key press');
      m.gradeSound('miss', 'hit');
      assert.equal(m.ctx.started.filter(function (x) { return x.kind === 'osc'; }).length, 0);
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

test('a chart note plays the character\'s instrument on a tone of the chord under it', function () {
  var sb = load({ value: 0 });
  var m = new sb.Music();
  m.init();
  m.start(100, 2); // the F song
  var t = m.origin + 2.4 * 1 + 0.6; // in the second bar
  m.ctx.started.length = 0;
  m.songNote('L', t, 0, 'reed', 0);
  m.songNote('R', t + 0.3, 1, 'golem', 0.9);
  var chord = m.chordAt(t).map(function (n) { return ((n % 12) + 12) % 12; });
  var oscs = m.ctx.started.filter(function (x) { return x.kind === 'osc' && x.node.type !== ''; });
  var reed = oscs.filter(function (x) { return x.time === t && x.node.type === 'sine' && x.node.frequency.value > 0; });
  var golem = oscs.filter(function (x) { return x.time === t + 0.3 && x.node.type === 'sawtooth'; });
  assert.equal(reed.length, 1);
  assert.equal(golem.length, 1);
  [reed[0], golem[0]].forEach(function (x) { assert.ok(chord.indexOf(pitchClass(x.node.frequency.value)) >= 0); });
  assert.ok(golem[0].node.frequency.value < reed[0].node.frequency.value); // golem plays low
});

test('a skill slot soundtrack takes over for its bars, then the loop comes back', function () {
  var sb = load({ value: 0 });
  var m = new sb.Music();
  m.init();
  m.start(120, 0); // 16th = 0.125 s, bar = 2 s
  var bar = 2;
  m.playPart('skill2', m.origin + bar, 1); // the second bar
  m.ctx.started.length = 0;
  m.step = 0;
  while (m.stepTime(m.step) < m.origin + 3 * bar) { m.playStep(m.step, m.stepTime(m.step)); m.step++; }
  function inPart(x) { return x.time >= m.origin + bar - 1e-9 && x.time < m.origin + 2 * bar - 1e-9; }
  var plucks = m.ctx.started.filter(function (x) {
    return x.kind === 'osc' && x.node.type === 'triangle' && x.node.frequency.value > 300;
  });
  assert.ok(plucks.length >= 12); // the loop's arpeggio, before and after
  plucks.forEach(function (x) { assert.ok(!inPart(x), 'loop arpeggio inside the phrase at ' + x.time); });
  // No drums or bass of its own: the chart's notes are those.
  var beats = m.ctx.started.filter(function (x) { return x.kind === 'osc' && x.node.type !== 'sine' && inPart(x); });
  assert.equal(beats.length, 0);
  assert.equal(m.ctx.started.filter(function (x) { return x.kind === 'noise' && inPart(x); }).length, 16); // its hats
  // Its chord is its own (the song's third chord), and chordAt reports it.
  var expect = Array.from(m.song.chords[2], function (c) { return m.song.root + c; });
  assert.deepEqual(Array.from(m.chordAt(m.origin + bar + 0.5)), expect);
  // After it, the loop's own chord for that bar (the third bar: chord 2).
  assert.deepEqual(Array.from(m.chordAt(m.origin + 2 * bar + 0.5)), expect);
  assert.deepEqual(Array.from(m.chordAt(m.origin + 0.5)), Array.from(m.song.chords[0], function (c) { return m.song.root + c; }));
});

test('with triplets in the chart the hats keep to the beats', function () {
  var sb = load({ value: 0 });
  var m = new sb.Music();
  m.init();
  m.start(120, 0);
  m.playPart('skill2', m.origin + 2, 1, true);
  m.ctx.started.length = 0;
  for (var s = 16; s < 32; s++) m.playStep(s, m.stepTime(s));
  var hats = m.ctx.started.filter(function (x) { return x.kind === 'noise'; }).map(function (x) { return Math.round((x.time - m.origin - 2) / 0.5 * 1000) / 1000; });
  assert.deepEqual(hats, [0, 1, 2, 3]);
});

test('every slot has its own soundtrack, and the foes have a minor one', function () {
  var sb = load({ value: 0 });
  var m = new sb.Music();
  m.init();
  m.start(120, 0);
  var seen = {};
  ['basic', 'skill1', 'skill2', 'ult', 'foe'].forEach(function (style, i) {
    var from = m.origin + 2 * (2 * i + 1);
    m.playPart(style, from, 2);
    m.ctx.started.length = 0;
    m.step = Math.round((from - m.origin) / 0.125);
    for (var k = 0; k < 32; k++) { m.playStep(m.step, m.stepTime(m.step)); m.step++; }
    var sig = m.ctx.started.map(function (x) { return Math.round((x.time - from) * 8) + x.kind + x.node.type; }).join(',');
    seen[sig] = style;
    if (style === 'foe') {
      var ch = m.chordAt(from + 0.1);
      assert.equal(ch[1] - ch[0], 3); // a minor third
    }
  });
  assert.equal(Object.keys(seen).length, 5);
});
