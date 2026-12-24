'use strict';
// Headless harness: fake page + fake audio clock running the real game scripts.
var fs = require('node:fs');
var path = require('node:path');
var vm = require('node:vm');

var LATENCY = 0.02;          // the fake device's output delay
var LAG = LATENCY + 0.01;    // and the 10 ms a sound takes to be heard (audio.js)

function fakeElement(id) {
  var classes = new Set(id === 'hints' || id === 'menu' || id === 'screen' ? ['hidden'] : []);
  var attrs = {};
  return {
    id: id,
    width: id === 'stage' ? 960 : 0,
    height: id === 'stage' ? 600 : 0,
    innerHTML: '',
    textContent: '',
    disabled: false,
    classList: {
      add: function (c) { classes.add(c); },
      remove: function (c) { classes.delete(c); },
      contains: function (c) { return classes.has(c); },
      toggle: function (c, on) { if (on === undefined) on = !classes.has(c); if (on) classes.add(c); else classes.delete(c); }
    },
    listeners: {},
    addEventListener: function (type, fn) { this.listeners[type] = fn; },
    querySelector: function () { return null; },
    getAttribute: function (k) { return attrs[k]; },
    setAttribute: function (k, v) { attrs[k] = v; },
    getBoundingClientRect: function () { return { left: 0, top: 0, width: 960, height: 600 }; },
    getContext: function () {
      return new Proxy({}, {
        get: function (target, prop) {
          if (prop in target) return target[prop];
          if (prop === 'createLinearGradient') return function () { return { addColorStop: function () {} }; };
          return function () {};
        },
        set: function (target, prop, v) { target[prop] = v; return true; }
      });
    }
  };
}

function param() {
  return { value: 0, setValueAtTime: function () {}, exponentialRampToValueAtTime: function () {} };
}
function audioNode() {
  var ctx = this && this.started ? this : null;
  var n = {
    connect: function (to) { n.to = to; }, disconnect: function () { n.to = null; }, frequency: param(), gain: param(), stop: function () {},
    start: function (t) { if (ctx) { ctx.started.push(t); ctx.sounds.push({ time: t, node: n }); } }
  };
  return n;
}

function boot(saved) {
  var perf = { now: 0 };
  var ctxRef = {};
  function FakeAudioContext() {
    ctxRef.ctx = this;
    this.currentTime = 0;
    this.state = 'running';
    this.sampleRate = 8000;
    this.outputLatency = LATENCY;
    this.started = []; // start times of every sound
    this.sounds = []; // { time, node } for every sound
    this.destination = audioNode();
    this.createGain = audioNode;
    this.createDynamicsCompressor = audioNode;
    this.createBiquadFilter = audioNode;
    this.createOscillator = audioNode;
    this.createBufferSource = audioNode;
    this.createBuffer = function (c, len) { return { getChannelData: function () { return new Float32Array(len); } }; };
    this.suspend = function () { this.state = 'suspended'; };
    this.resume = function () { this.state = 'running'; };
  }
  var els = {};
  var pads = [fakeElement('padL'), fakeElement('padR')];
  pads[0].setAttribute('data-lane', 'L');
  pads[1].setAttribute('data-lane', 'R');
  var store = saved || {};
  var sandbox = {
    performance: { now: function () { return perf.now; } },
    AudioContext: FakeAudioContext,
    setInterval: function () { return 1; },
    clearInterval: function () {},
    requestAnimationFrame: function (fn) { sandbox.__frame = fn; },
    localStorage: {
      getItem: function (k) { return k in store ? store[k] : null; },
      setItem: function (k, v) { store[k] = String(v); },
      removeItem: function (k) { delete store[k]; }
    },
    document: {
      hidden: false,
      getElementById: function (id) { return els[id] || (els[id] = fakeElement(id)); },
      querySelectorAll: function () { return pads; },
      addEventListener: function (type, fn) { sandbox['doc_' + type] = fn; }
    },
    addEventListener: function (type, fn) { sandbox['on_' + type] = fn; }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  ['rhythm.js', 'combat.js', 'audio.js', 'game.js'].forEach(function (f) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', f), 'utf8'), sandbox, { filename: f });
  });

  var api = sandbox.PulseParade;
  var h = {
    api: api,
    game: api.game,
    els: els,
    store: store,
    sandbox: sandbox,
    ctx: function () { return ctxRef.ctx; },
    // Advance both clocks so the audible time is `t`, then run one frame.
    advanceTo: function (t) {
      var ctx = ctxRef.ctx;
      var target = t + LAG;
      if (target > ctx.currentTime) {
        perf.now += (target - ctx.currentTime) * 1000;
        ctx.currentTime = target;
      }
      sandbox.__frame();
    },
    // Let time pass without the audio clock (as while paused), then run a frame.
    tick: function (sec) { perf.now += sec * 1000; sandbox.__frame(); },
    wait: function (sec) {
      var ctx = ctxRef.ctx;
      var steps = Math.ceil(sec / 0.05);
      for (var i = 0; i < steps; i++) h.advanceTo(ctx.currentTime - LAG + 0.05);
    },
    press: function (lane) { api.onPress(lane, perf.now); },
    // Key events with the event fields given (key, code).
    down: function (e) { sandbox.on_keydown(Object.assign({ timeStamp: perf.now, repeat: false, preventDefault: function () {} }, e)); },
    up: function (e) { sandbox.on_keyup(Object.assign({ timeStamp: perf.now }, e)); },
    key: function (k) { sandbox.on_keydown({ key: k, timeStamp: perf.now, repeat: false, preventDefault: function () {} }); },
    // Play the current phrase, hitting each note `err` seconds late (null = never press).
    // Holds are held to their end; decoys are left alone.
    release: function (lane) { api.onRelease(lane, perf.now); },
    playPhrase: function (err) {
      var notes = h.game.phrase.notes.slice().sort(function (a, b) { return a.time - b.time; });
      if (err === null) notes = [];
      // Presses and hold releases in time order, so taps in one lane can
      // land while a hold in the other lane is still down.
      var steps = [];
      notes.forEach(function (n) {
        if (n.decoy) return;
        steps.push({ at: n.time + err, note: n, press: true });
        if (n.hold) steps.push({ at: n.endTime - 0.02 + err, note: n, press: false });
      });
      steps.sort(function (a, b) { return a.at - b.at || (a.press ? 1 : -1); });
      steps.forEach(function (st) {
        var n = st.note;
        if (st.press && n.judged) return;
        if (!st.press && !n.holding) return;
        h.advanceTo(st.at);
        if (st.press) { if (!n.judged) h.press(n.lane); }
        else if (n.holding) h.release(n.lane);
      });
      var end = h.game.phrase ? h.game.phrase.end : 0;
      h.advanceTo(end + 0.5);
      // let delayed steps run
      for (var i = 0; i < 40 && h.game.mode === 'between'; i++) h.wait(0.05);
      return notes;
    }
  };
  return h;
}

module.exports = { boot: boot, LATENCY: LATENCY };
