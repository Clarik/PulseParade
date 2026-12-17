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
  var n = { connect: function () {}, frequency: param(), gain: param(), type: '' };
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
    return node({ start: function (t) { self.started.push({ kind: kind, time: t }); }, stop: function () {} });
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
  // 100 ms after the timestamp -> 3.1 s on the context clock
  assert.ok(Math.abs(m.perfToContext(10000) - 3.1) < 1e-9);
  assert.ok(Math.abs(m.audibleTime() - 3.1) < 1e-9);
});

test('perfToContext falls back to currentTime minus output latency', function () {
  var perf = { value: 5000 };
  var sb = load(perf);
  var m = new sb.Music();
  m.init();
  m.ctx.currentTime = 2.0;
  // event happened 50 ms ago
  assert.ok(Math.abs(m.perfToContext(4950) - (2.0 - 0.02 - 0.05)) < 1e-9);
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
  assert.ok(Math.abs(a - 3.98) < 1e-9);
});

test('a stale output timestamp is ignored', function () {
  var perf = { value: 60000 };
  var sb = load(perf);
  var m = new sb.Music();
  m.init();
  m.ctx.currentTime = 4.0;
  // Timestamp from before a long pause: would put the clock ~56 s ahead.
  m.ctx.getOutputTimestamp = function () { return { contextTime: 3.9, performanceTime: 4000 }; };
  assert.ok(Math.abs(m.audibleTime() - (4.0 - 0.02)) < 1e-9);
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

test('a chart hit is scheduled at its exact time, and never in the past', function () {
  var sb = load({ value: 0 });
  var m = new sb.Music();
  m.init();
  m.ctx.currentTime = 3;
  m.chartHit('L', 3.75);
  m.chartHit('R', 4.125);
  var times = m.ctx.started.map(function (s) { return s.time; });
  assert.ok(times.indexOf(3.75) >= 0);
  assert.ok(times.indexOf(4.125) >= 0);
  times.forEach(function (t) { assert.ok(t === 3.75 || t === 4.125); });
  m.ctx.started.length = 0;
  m.chartHit('L', 2.5);
  assert.equal(m.ctx.started.length, 0);
});
