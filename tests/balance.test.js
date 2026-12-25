'use strict';
// Simulated battles with fixed grade mixes: timing has to matter.
// The automatic player lives in sim.js (run `node tests/sim.js` for a report).
var test = require('node:test');
var assert = require('node:assert/strict');
var S = require('./sim.js');

test('a skilled player (mostly Perfect/Great) always wins', function () {
  assert.equal(S.winRate(S.PROFILES.skilled), 1);
});

test('Good hits earn no Sparks, so only landing Good loses', function () {
  assert.ok(S.winRate(S.PROFILES.good) < 0.1);
});

test('landing about a third Great or better is a real struggle', function () {
  var r = S.winRate(S.PROFILES.middling);
  assert.ok(r > 0.1 && r < 0.7, 'middling win rate ' + r);
});

test('missing half the notes loses', function () {
  assert.ok(S.winRate(S.PROFILES.bad) < 0.1);
});

test('every possible band of three can win with skilled play', function () {
  var bands = S.allBands();
  var n = require('../js/combat.js').ROSTER.length;
  assert.equal(bands.length, n * (n - 1) * (n - 2) / 6);
  // Skilled play still misses one note in twenty, so about one fight in ten
  // thousand goes wrong by pure bad luck. No band may do so more than once in
  // 40, and all of them together must win 99.9%.
  var sum = 0;
  bands.forEach(function (party) {
    var r = S.winRate(S.PROFILES.skilled, party);
    assert.ok(r >= 39 / 40, party.join('/') + ' ' + r);
    sum += r;
  });
  assert.ok(sum / bands.length >= 0.999, 'all bands: ' + sum / bands.length);
});

test('timing matters for every band: sloppy play wins far less than skilled', function () {
  S.allBands().forEach(function (party) {
    assert.ok(S.winRate(S.PROFILES.sloppy, party) <= 0.5, party.join('/'));
  });
});

test('custom battles: skilled play beats any single foe with every band', function () {
  var C = require('../js/combat.js');
  C.ENEMY_ORDER.forEach(function (foe) {
    S.allBands().forEach(function (party) {
      assert.equal(S.winRate(S.PROFILES.skilled, party, 10, [foe]), 1, foe + ' vs ' + party.join('/'));
    });
  });
});
