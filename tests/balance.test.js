'use strict';
// Simulated battles with fixed grade mixes: timing has to matter.
var test = require('node:test');
var assert = require('node:assert/strict');
var C = require('../js/combat.js');

function sim(profile, seed) {
  var s = C.newGame(seed);
  var rnd = C.makeRng(seed * 7 + 1);
  function pick() {
    var x = rnd(), acc = 0;
    for (var k in profile) { acc += profile[k]; if (x < acc) return k; }
    return 'miss';
  }
  for (var turn = 0; turn < 400; turn++) {
    C.readyHeroes(s).forEach(function (h) {
      if (C.waveCleared(s)) return;
      var hurt = s.heroes.some(function (x) { return x.hp > 0 && x.hp < x.maxHp * 0.5; });
      var key = s.groove >= 50 && (h.id !== 'chime' || hurt) ? 'special' : 'attack';
      C.beginHeroAction(s, h.id, key, C.livingEnemies(s)[0].uid).forEach(function (n) { C.applyNote(s, n, pick()); });
    });
    if (C.waveCleared(s)) {
      if (C.isLastWave(s)) return true;
      C.nextWave(s);
      continue;
    }
    C.buildEnemyPhrase(s).forEach(function (n) { C.applyNote(s, n, pick()); });
    if (C.partyDown(s)) return false;
    C.startPlayerTurn(s);
  }
  return false;
}

function winRate(profile) {
  var wins = 0;
  for (var i = 1; i <= 40; i++) if (sim(profile, i)) wins++;
  return wins / 40;
}

test('a skilled player (mostly Perfect/Great) always wins', function () {
  assert.equal(winRate({ perfect: 0.45, great: 0.35, good: 0.15, miss: 0.05 }), 1);
});

test('only landing Good hits is a real struggle', function () {
  var r = winRate({ good: 1 });
  assert.ok(r > 0.1 && r < 0.7, 'all-Good win rate ' + r);
});

test('missing half the notes loses', function () {
  assert.ok(winRate({ perfect: 0.05, great: 0.15, good: 0.3, miss: 0.5 }) < 0.1);
});
