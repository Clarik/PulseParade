'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var C = require('../js/combat.js');

test('noteDamage scales with grade: Perfect > Great > Good > Miss', function () {
  assert.equal(C.noteDamage(10, 'perfect', 0), 15);
  assert.equal(C.noteDamage(10, 'great', 0), 12);
  assert.equal(C.noteDamage(10, 'good', 0), 8);
  assert.equal(C.noteDamage(10, 'miss', 0), 0);
});

test('combo bonus adds 3% per note and caps at +30%', function () {
  assert.equal(C.comboBonus(0), 1);
  assert.ok(Math.abs(C.comboBonus(5) - 1.15) < 1e-9);
  assert.ok(Math.abs(C.comboBonus(10) - 1.3) < 1e-9);
  assert.ok(Math.abs(C.comboBonus(40) - 1.3) < 1e-9);
  assert.equal(C.noteDamage(10, 'perfect', 10), 20); // 15 * 1.3 = 19.5 -> 20
});

test('blockedDamage: Perfect block takes nothing, Miss takes all', function () {
  assert.equal(C.blockedDamage(20, 'perfect'), 0);
  assert.equal(C.blockedDamage(20, 'great'), 5);
  assert.equal(C.blockedDamage(20, 'good'), 12);
  assert.equal(C.blockedDamage(20, 'miss'), 20);
});

test('healAmount uses the hit multipliers', function () {
  assert.equal(C.healAmount(6, 'perfect'), 9);
  assert.equal(C.healAmount(6, 'miss'), 0);
});

test('newGame builds three heroes and the first wave', function () {
  var s = C.newGame(1);
  assert.deepEqual(s.heroes.map(function (h) { return h.id; }), ['kettle', 'reed', 'chime']);
  assert.equal(s.enemies.length, C.WAVES[0].enemies.length);
  assert.equal(s.groove, 0);
});

test('specials need groove; attacks mark the hero as acted', function () {
  var s = C.newGame(1);
  assert.equal(C.canUse(s, 'kettle', 'special'), false);
  s.groove = 60;
  var notes = C.beginHeroAction(s, 'kettle', 'special', s.enemies[0].uid);
  assert.equal(notes.length, C.HEROES.kettle.skills.special.pattern.length);
  assert.equal(s.groove, 10);
  assert.equal(C.findHero(s, 'kettle').acted, true);
  assert.equal(C.beginHeroAction(s, 'kettle', 'attack', s.enemies[0].uid), null);
});

test('a perfect Thump on a moth: damage grows with combo and KOs it', function () {
  var s = C.newGame(1);
  var moth = s.enemies[0];
  moth.hp = 40; // already worn down
  var notes = C.beginHeroAction(s, 'kettle', 'attack', moth.uid);
  var dealt = [];
  notes.forEach(function (n) {
    C.applyNote(s, n, 'perfect').forEach(function (e) { if (e.type === 'damage') dealt.push(e.amount); });
  });
  // 15, 15*1.03, 15*1.06 -> 15, 15, 16: the third is capped at the moth's last 10 HP,
  // and the fourth note (15*1.09 -> 16) moves on to the second moth.
  assert.deepEqual(dealt, [15, 15, 10, 16]);
  assert.equal(moth.hp, 0);
  assert.equal(s.enemies[1].hp, 90 - 16);
  assert.equal(s.combo, 4);
  assert.equal(s.groove, 24);
});

test('a missed note breaks the combo and deals nothing', function () {
  var s = C.newGame(1);
  var notes = C.beginHeroAction(s, 'kettle', 'attack', s.enemies[0].uid);
  C.applyNote(s, notes[0], 'great');
  var ev = C.applyNote(s, notes[1], 'miss');
  assert.equal(s.combo, 0);
  assert.equal(ev[0].amount, 0);
});

test('a hit aimed at a fallen enemy moves to the next living one', function () {
  var s = C.newGame(1);
  s.enemies[0].hp = 0;
  var notes = C.beginHeroAction(s, 'kettle', 'attack', s.enemies[0].uid);
  var ev = C.applyNote(s, notes[0], 'good');
  assert.equal(ev[0].id, s.enemies[1].uid);
  assert.equal(s.enemies[1].hp, 90 - 8);
});

test('Gust Trill hits every living enemy', function () {
  var s = C.newGame(1);
  var notes = C.beginHeroAction(s, 'reed', 'attack', null);
  var ev = C.applyNote(s, notes[0], 'perfect');
  assert.equal(ev.filter(function (e) { return e.type === 'damage'; }).length, 2);
});

test('Soothing Peal heals living heroes up to their max', function () {
  var s = C.newGame(1);
  s.groove = 50;
  s.heroes[0].hp = 100; s.heroes[1].hp = 90;
  var notes = C.beginHeroAction(s, 'chime', 'special', null);
  C.applyNote(s, notes[0], 'perfect');
  assert.equal(s.heroes[0].hp, 109);
  assert.equal(s.heroes[1].hp, 95); // capped at max 95
});

test('enemy phrase: one block note per hit, one beat apart', function () {
  var s = C.newGame(7);
  C.startWave(s, 1); // moth (1 hit) + slug (2 hits)
  var notes = C.buildEnemyPhrase(s);
  assert.equal(notes.length, 3);
  assert.deepEqual(notes.map(function (n) { return n.beat; }), [0, 1, 2]);
  notes.forEach(function (n) {
    assert.equal(n.kind, 'block');
    assert.ok(n.lane === 'L' || n.lane === 'R');
    assert.ok(C.findHero(s, n.heroId));
  });
});

test('blocking reduces damage and can knock a hero out', function () {
  var s = C.newGame(3);
  var notes = C.buildEnemyPhrase(s);
  var hero = C.findHero(s, notes[0].heroId);
  C.applyNote(s, notes[0], 'great');
  assert.equal(hero.hp, hero.maxHp - 6); // 22 * 0.25 = 5.5 -> 6
  hero.hp = 5;
  var ev = C.applyNote(s, Object.assign({}, notes[0], { heroId: hero.id }), 'miss');
  assert.equal(hero.hp, 0);
  assert.equal(ev[1].type, 'ko');
});

test('a dead attacker does no damage', function () {
  var s = C.newGame(3);
  var notes = C.buildEnemyPhrase(s);
  C.findEnemy(s, notes[0].attacker).hp = 0;
  assert.deepEqual(C.applyNote(s, notes[0], 'miss'), []);
});

test('nextWave revives downed heroes and heals the rest', function () {
  var s = C.newGame(1);
  s.heroes[0].hp = 0;
  s.heroes[1].hp = 50;
  s.heroes[0].acted = true;
  C.nextWave(s);
  assert.equal(s.wave, 1);
  assert.equal(s.heroes[0].hp, 36); // 30% of 120
  assert.equal(s.heroes[1].hp, 79); // 50 + 29 (30% of 95 rounded)
  assert.equal(s.heroes[0].acted, false);
  assert.equal(s.enemies.length, 2);
});

test('waves and party state checks', function () {
  var s = C.newGame(1);
  assert.equal(C.waveCleared(s), false);
  s.enemies.forEach(function (e) { e.hp = 0; });
  assert.equal(C.waveCleared(s), true);
  s.heroes.forEach(function (h) { h.hp = 0; });
  assert.equal(C.partyDown(s), true);
  C.startWave(s, C.WAVES.length - 1);
  assert.equal(C.isLastWave(s), true);
});

test('seeded rng repeats', function () {
  var a = C.makeRng(42), b = C.makeRng(42);
  for (var i = 0; i < 5; i++) assert.equal(a(), b());
});
