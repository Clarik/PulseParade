'use strict';
// A simple automatic player used by the balance tests: picks heroes, skills
// and targets the way a sensible player would, with grades drawn from a
// fixed mix. Not part of the game.
var C = require('../js/combat.js');

function hurt(s, frac) {
  return s.heroes.filter(function (x) { return x.hp > 0 && x.hp < x.maxHp * frac; });
}

// Enemy this hero should hit: one it beats on element, then the weakest.
function bestTarget(s, heroId) {
  var el = C.HEROES[heroId].element;
  return C.livingEnemies(s).slice().sort(function (a, b) {
    var ea = C.elementMult(el, a.element), eb = C.elementMult(el, b.element);
    return eb - ea || a.hp - b.hp;
  })[0];
}

function useful(s, h, key) {
  var sk = C.HEROES[h.id].skills[key];
  if (!C.canUse(s, h.id, key)) return false;
  if (sk.kind === 'heal') {
    var down = s.heroes.some(function (x) { return x.hp <= 0; });
    return (sk.revive && down) || hurt(s, key === 'skill1' ? 0.7 : 0.5).length > 0;
  }
  if (sk.kind === 'buff') return C.readyHeroes(s).some(function (x) { return x.id !== h.id; });
  if (sk.kind === 'encore') {
    // Everyone else has played, and someone else is still standing.
    return C.readyHeroes(s).length === 1 && C.livingHeroes(s).length > 1;
  }
  if (sk.kind === 'shield') return key !== 'skill1';
  if (sk.kind === 'taunt') {
    // Stand in front when a bandmate is hurt and the wall can take it.
    return h.hp > h.maxHp * 0.5 && hurt(s, 0.6).some(function (x) { return x.id !== h.id; });
  }
  return true;
}

function chooseSkill(s, h) {
  var order = ['ult', 'skill2', 'skill1'];
  for (var i = 0; i < order.length; i++) {
    var key = order[i];
    var sk = C.HEROES[h.id].skills[key];
    if (!useful(s, h, key)) continue;
    // Save up for the ult unless the skill is support that is needed now.
    // Dust is worth spreading while some enemy is still clean.
    var dusty = sk.poison && C.livingEnemies(s).some(function (e) { return !e.poison; });
    if (key === 'skill2' && sk.kind === 'hit' && !sk.stun && !dusty && s.sparks < 6) continue;
    // A Spark builder charges up until the pool is nearly full.
    var builds = sk.gain > 2 && s.sparks < C.SPARK_MAX - 1;
    if (key === 'skill1' && sk.kind === 'hit' && !dusty && !builds) continue;
    // A combo burst waits for a long combo.
    if (key === 'ult' && sk.burst && s.combo < 15) continue;
    // Overload waits until the pool is nearly full.
    if (key === 'ult' && sk.overload && s.sparks < C.SPARK_MAX - 1) continue;
    return key;
  }
  return 'basic';
}

// Conductor cues first, and plays Da Capo last.
function nextHero(s) {
  var ready = C.readyHeroes(s);
  var baton = ready.filter(function (h) { return h.id === 'baton'; })[0];
  var others = ready.filter(function (h) { return h.id !== 'baton'; });
  if (baton && (others.length === 0 || s.sparks < 4)) return baton;
  return others[0] || baton;
}

// `foes` (optional) makes it a one-fight custom battle.
function sim(profile, seed, party, foes) {
  var s = C.newGame(seed, party, foes);
  var rnd = C.makeRng(seed * 7 + 1);
  function pick() {
    var x = rnd(), acc = 0;
    for (var k in profile) { acc += profile[k]; if (x < acc) return k; }
    return 'miss';
  }
  for (var turn = 0; turn < 400; turn++) {
    for (var step = 0; step < 12 && !C.waveCleared(s); step++) {
      var h = nextHero(s);
      if (!h) break;
      var key = chooseSkill(s, h);
      var target = bestTarget(s, h.id);
      var notes = C.beginHeroAction(s, h.id, key, target.uid, C.suggestAlly(s, h.id, key));
      notes.forEach(function (n) { n.grade = pick(); C.applyNote(s, n, n.grade); });
      C.finishHeroAction(s, notes);
    }
    if (C.waveCleared(s)) {
      if (C.isLastWave(s)) return true;
      C.nextWave(s);
      continue;
    }
    C.beginEnemyTurn(s);
    if (C.waveCleared(s)) continue;
    var foeNotes = C.buildEnemyPhrase(s);
    foeNotes.forEach(function (n) { C.applyNote(s, n, pick()); });
    C.finishEnemyPhrase(s, foeNotes);
    if (C.partyDown(s)) return false;
    C.startPlayerTurn(s);
    if (C.partyDown(s)) return false; // poison can finish the band
    if (C.waveCleared(s)) continue; // a reflected hit can finish the last foe
  }
  return false;
}

function winRate(profile, party, runs, foes) {
  runs = runs || 40;
  var wins = 0;
  for (var i = 1; i <= runs; i++) if (sim(profile, i, party, foes)) wins++;
  return wins / runs;
}

function allBands() {
  var R = C.ROSTER, out = [];
  for (var a = 0; a < R.length; a++)
    for (var b = a + 1; b < R.length; b++)
      for (var c = b + 1; c < R.length; c++) out.push([R[a], R[b], R[c]]);
  return out;
}

var PROFILES = {
  skilled: { perfect: 0.45, great: 0.35, good: 0.15, miss: 0.05 },
  mixed: { perfect: 0.25, great: 0.35, good: 0.3, miss: 0.1 },
  good: { good: 1 },
  // About 35% Great or better: earns some Sparks, not many.
  middling: { perfect: 0.1, great: 0.25, good: 0.55, miss: 0.1 },
  sloppy: { perfect: 0.1, great: 0.2, good: 0.35, miss: 0.35 },
  bad: { perfect: 0.05, great: 0.15, good: 0.3, miss: 0.5 }
};

module.exports = { sim: sim, winRate: winRate, allBands: allBands, PROFILES: PROFILES };

if (require.main === module) {
  var bands = allBands();
  Object.keys(PROFILES).forEach(function (p) {
    var rates = bands.map(function (b) { return { b: b.join('/'), r: winRate(PROFILES[p], b) }; });
    rates.sort(function (x, y) { return x.r - y.r; });
    var avg = rates.reduce(function (a, x) { return a + x.r; }, 0) / rates.length;
    console.log(p, 'default', winRate(PROFILES[p]), 'avg', avg.toFixed(2), 'min', rates[0].b, rates[0].r, 'max', rates[rates.length - 1].b, rates[rates.length - 1].r);
  });
}
