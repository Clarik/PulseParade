'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var C = require('../js/combat.js');

// Foes with a kit pick moves by Sparks; with none they only play their Q.
function calm(s) { s.foeSparks = 0; return s; }
var BOSS_WAVE = C.WAVES.length - 1;
function PW(hero, key) { return C.HEROES[hero].skills[key].power; }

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

test('elements form a cycle: each beats the next and loses to the one before', function () {
  var order = C.ELEMENT_ORDER;
  assert.equal(order.length, 3);
  order.forEach(function (el, i) {
    var next = order[(i + 1) % 3];
    assert.equal(C.ELEMENTS[el].beats, next);
    assert.equal(C.elementMult(el, next), 1.5);
    assert.equal(C.elementMult(next, el), 0.75);
    assert.equal(C.elementMult(el, el), 1);
    assert.equal(C.elementEdge(el, next), 'strong');
    assert.equal(C.elementEdge(next, el), 'weak');
    assert.equal(C.elementEdge(el, el), null);
  });
  assert.equal(C.elementMult('boom', 'twang'), C.ADVANTAGE);
  assert.equal(C.elementMult('boom', null), 1);
  assert.equal(C.noteDamage(10, 'perfect', 0, 1.5), 23); // 22.5 -> 23
});

test('every hero and enemy has an element, and each element has at least two heroes', function () {
  var count = {};
  C.ROSTER.forEach(function (id) {
    var el = C.HEROES[id].element;
    assert.ok(C.ELEMENTS[el], id);
    count[el] = (count[el] || 0) + 1;
  });
  C.ELEMENT_ORDER.forEach(function (el) { assert.ok(count[el] >= 2, el); });
  Object.keys(C.ENEMIES).forEach(function (k) { assert.ok(C.ELEMENTS[C.ENEMIES[k].element], k); });
});

test('hero hits: strong element x1.5, weak x0.75, with the edge on the event', function () {
  var s = C.newGame(1); // kettle (Boom), reed (Breeze), chime (Twang) vs two Breeze moths
  var moth = s.enemies[0];
  var ev = C.applyNote(s, C.beginHeroAction(s, 'chime', 'basic', moth.uid)[0], 'perfect');
  assert.equal(ev[0].amount, C.noteDamage(PW('chime', 'basic'), 'perfect', 0, 1.5));
  assert.equal(ev[0].edge, 'strong');
  s.combo = 0;
  ev = C.applyNote(s, C.beginHeroAction(s, 'kettle', 'basic', moth.uid)[0], 'perfect');
  assert.equal(ev[0].amount, C.noteDamage(PW('kettle', 'basic'), 'perfect', 0, 0.75));
  assert.equal(ev[0].edge, 'weak');
  s.combo = 0;
  ev = C.applyNote(s, C.beginHeroAction(s, 'reed', 'basic', null)[0], 'perfect');
  assert.equal(ev[0].edge, null); // Breeze on Breeze
  assert.equal(C.applyNote(s, C.beginHeroAction(C.newGame(1), 'chime', 'basic', moth.uid)[0], 'miss')[0].edge, null);
});

test('enemy hits use elements too', function () {
  var s = C.newGame(1);
  var moth = s.enemies[0];
  function hit(heroId) { return { kind: 'block', attacker: moth.uid, heroId: heroId, raw: 13 }; }
  var ev = C.applyNote(s, hit('kettle'), 'miss'); // Breeze beats Boom
  assert.equal(ev[0].amount, 20); // 13 * 1.5 = 19.5 -> 20
  assert.equal(ev[0].edge, 'strong');
  ev = C.applyNote(s, hit('chime'), 'miss'); // Twang beats Breeze
  assert.equal(ev[0].amount, 10); // 9.75 -> 10
  assert.equal(ev[0].edge, 'weak');
  ev = C.applyNote(s, hit('reed'), 'perfect');
  assert.equal(ev[0].amount, 0);
  assert.equal(ev[0].edge, null);
});

test('newGame builds three heroes, the first wave and starting Sparks', function () {
  var s = C.newGame(1);
  assert.deepEqual(s.heroes.map(function (h) { return h.id; }), ['kettle', 'reed', 'chime']);
  assert.equal(s.enemies.length, C.WAVES[0].enemies.length);
  assert.equal(s.sparks, C.SPARK_START);
});

test('Sparks earned: 1 at 25% of notes hit Great or better, 2 at 75%; Good hits earn none', function () {
  function g(hits, n) { var a = []; for (var i = 0; i < n; i++) a.push(i < hits ? 'great' : 'miss'); return a; }
  assert.equal(C.sparksEarned(2, ['good', 'good', 'good', 'good']), 0);
  assert.equal(C.sparksEarned(2, ['perfect', 'good', 'good', 'good']), 1);
  assert.deepEqual([0, 1, 2, 3, 4].map(function (h) { return C.sparksEarned(2, g(h, 4)); }), [0, 1, 1, 2, 2]);
  assert.deepEqual([1, 2, 3, 4].map(function (h) { return C.sparksEarned(2, g(h, 5)); }), [0, 1, 1, 2]);
  assert.equal(C.sparksEarned(0, g(4, 4)), 0);
});

test('every hero has 4 skills: free basic, Skill 1 for 1, Skill 2 for 2, ult for 4; Basic and Skill 1 earn Sparks', function () {
  C.ROSTER.forEach(function (id) {
    var h = C.HEROES[id];
    assert.deepEqual(Object.keys(h.skills), C.SKILL_KEYS, id);
    assert.equal(h.skills.basic.cost, 0);
    assert.equal(h.skills.skill1.cost, 1);
    assert.equal(h.skills.skill2.cost, 2);
    assert.equal(h.skills.ult.cost, 4);
    assert.equal(h.skills.basic.gain, 2);
    assert.ok(h.skills.skill1.gain >= 2, id);
    assert.equal(h.skills.skill2.gain, 0);
    assert.equal(h.skills.ult.gain, 0);
    C.SKILL_KEYS.forEach(function (k) {
      var sk = h.skills[k];
      assert.ok(sk.pattern.length >= 2, id + ' ' + k);
      sk.pattern.forEach(function (p) { assert.ok(p.lane === 'L' || p.lane === 'R'); });
    });
  });
});

// What an ultimate does beyond its kind and target: its special extras.
function ultEffect(id) {
  var u = C.HEROES[id].skills.ult;
  var extras = Object.keys(u).filter(function (k) {
    return ['name', 'kind', 'target', 'power', 'cost', 'gain', 'pattern'].indexOf(k) < 0;
  }).sort();
  return { kind: u.kind, target: u.target, extras: extras };
}

test('every ultimate is different: no two do the same thing', function () {
  var seen = {};
  C.ROSTER.forEach(function (id) {
    var e = ultEffect(id);
    // A plain hit or heal is not an ultimate of its own.
    assert.ok(e.kind === 'encore' || e.extras.length > 0, id + ' ult has no special effect');
    var key = e.kind + '/' + e.target + '/' + e.extras.join('+');
    assert.equal(seen[key], undefined, id + ' ult does the same as ' + seen[key]);
    seen[key] = id;
  });
});

test('skills spend Sparks; Basic and Skill 1 earn them back, capped at 6', function () {
  var s = C.newGame(1);
  assert.equal(C.canUse(s, 'kettle', 'ult'), false);
  assert.equal(C.canUse(s, 'kettle', 'skill2'), true);
  var notes = C.beginHeroAction(s, 'kettle', 'skill1', null);
  assert.equal(s.sparks, 1);
  assert.equal(C.findHero(s, 'kettle').acted, true);
  assert.equal(C.beginHeroAction(s, 'kettle', 'basic', s.enemies[0].uid), null);
  notes.forEach(function (n) { n.grade = 'great'; });
  var ev = C.finishHeroAction(s, notes);
  assert.deepEqual(ev[0], { type: 'sparks', side: 'hero', id: 'kettle', amount: 2 });
  assert.equal(s.sparks, 3); // Skill 1 nets +1
  s.sparks = 5;
  notes = C.beginHeroAction(s, 'reed', 'basic', null);
  notes.forEach(function (n) { n.grade = 'perfect'; });
  assert.equal(C.finishHeroAction(s, notes)[0].amount, 1);
  assert.equal(s.sparks, C.SPARK_MAX);
  s.sparks = 4;
  C.beginHeroAction(s, 'chime', 'ult', null);
  assert.equal(s.sparks, 0);
});

test('a perfect Ding on a moth: damage grows with combo and KOs it', function () {
  var s = C.newGame(1);
  var moth = s.enemies[0];
  moth.hp = 40; // already worn down
  var notes = C.beginHeroAction(s, 'chime', 'basic', moth.uid);
  var dealt = [];
  notes.forEach(function (n) {
    C.applyNote(s, n, 'perfect').forEach(function (e) { if (e.type === 'damage') dealt.push(e.amount); });
  });
  // Each note is Strong and grows 3% per note of combo. The note that would
  // overkill is capped at the moth's last HP; the rest move on to the second moth.
  var full = notes.map(function (n, i) { return C.noteDamage(PW('chime', 'basic'), 'perfect', i, 1.5); });
  var left = 40, toMoth = [], toNext = 0;
  full.forEach(function (d) {
    if (left > 0) { toMoth.push(Math.min(d, left)); left -= Math.min(d, left); } else toNext += d;
  });
  assert.ok(full[1] >= full[0] && full[5] > full[0]);
  assert.deepEqual(dealt.slice(0, toMoth.length), toMoth);
  assert.equal(moth.hp, 0);
  assert.equal(s.enemies[1].hp, 115 - toNext);
  assert.equal(s.combo, notes.length);
});

test('a missed note breaks the combo and deals nothing', function () {
  var s = C.newGame(1);
  var notes = C.beginHeroAction(s, 'kettle', 'basic', s.enemies[0].uid);
  C.applyNote(s, notes[0], 'great');
  var ev = C.applyNote(s, notes[1], 'miss');
  assert.equal(s.combo, 0);
  assert.equal(ev[0].amount, 0);
});

test('a hit aimed at a fallen enemy moves to the next living one', function () {
  var s = C.newGame(1);
  s.enemies[0].hp = 0;
  var notes = C.beginHeroAction(s, 'kettle', 'basic', s.enemies[0].uid);
  var ev = C.applyNote(s, notes[0], 'good');
  assert.equal(ev[0].id, s.enemies[1].uid);
  assert.equal(s.enemies[1].hp, 115 - C.noteDamage(PW('kettle', 'basic'), 'good', 0, 0.75));
});

test('Gust Trill hits every living enemy', function () {
  var s = C.newGame(1);
  var notes = C.beginHeroAction(s, 'reed', 'basic', null);
  var ev = C.applyNote(s, notes[0], 'perfect');
  assert.equal(ev.filter(function (e) { return e.type === 'damage'; }).length, 2);
});

test('Soothing Peal heals living heroes up to their max, and never a downed one', function () {
  var s = C.newGame(1);
  s.heroes[0].hp = 0; s.heroes[1].hp = 90; s.heroes[2].hp = 50;
  var notes = C.beginHeroAction(s, 'chime', 'skill2', null);
  C.applyNote(s, notes[0], 'perfect');
  assert.equal(s.heroes[0].hp, 0);
  assert.equal(s.heroes[1].hp, Math.min(95, 90 + C.healAmount(PW('chime', 'skill2'), 'perfect'))); // max 95
  assert.equal(s.heroes[2].hp, 50 + C.healAmount(PW('chime', 'skill2'), 'perfect'));
});

test('Cue: the picked bandmate\'s next attack hits harder, scaled by timing, then it is used up', function () {
  assert.equal(C.buffSize(['perfect', 'perfect', 'perfect', 'perfect']), 0.5);
  assert.equal(C.buffSize(['good', 'good', 'good', 'good']), 0.2);
  assert.equal(C.buffSize(['great', 'great', 'perfect', 'good']), 0.4); // 0.375 -> 0.4
  assert.equal(C.buffSize(['miss', 'miss', 'miss', 'miss']), 0);
  var s = C.newGame(1, ['kettle', 'baton', 'aria']);
  var notes = C.beginHeroAction(s, 'baton', 'skill1', null, 'kettle');
  assert.equal(notes[0].allyId, 'kettle');
  notes.forEach(function (n) { n.grade = 'perfect'; });
  var ev = C.finishHeroAction(s, notes);
  assert.ok(ev.some(function (e) { return e.type === 'buff' && e.id === 'kettle' && e.amount === 50; }));
  var kettle = C.findHero(s, 'kettle');
  assert.equal(kettle.buff, 0.5);
  s.combo = 0;
  var hit = C.beginHeroAction(s, 'kettle', 'basic', s.enemies[0].uid);
  var dmg = C.applyNote(s, hit[0], 'perfect')[0].amount;
  assert.equal(dmg, C.noteDamage(PW('kettle', 'basic'), 'perfect', 0, 0.75 * 1.5)); // weak vs moth, +50% cue
  hit.forEach(function (n) { n.grade = n.grade || 'perfect'; });
  C.finishHeroAction(s, hit);
  assert.equal(kettle.buff, 0);
});

test('Cue and single heals only pick living bandmates; a revive may pick a downed one', function () {
  var s = C.newGame(1, ['kettle', 'baton', 'aria']);
  s.heroes[0].hp = 0;
  assert.deepEqual(C.allyChoices(s, 'baton', 'skill1').map(function (h) { return h.id; }), ['baton', 'aria']);
  assert.deepEqual(C.allyChoices(s, 'aria', 'skill1').map(function (h) { return h.id; }), ['baton', 'aria']);
  assert.deepEqual(C.allyChoices(s, 'aria', 'ult').map(function (h) { return h.id; }), ['kettle', 'baton', 'aria']);
  assert.deepEqual(C.allyChoices(s, 'aria', 'basic'), []);
  // Asking to heal the downed kettle falls back to a living bandmate.
  var notes = C.beginHeroAction(s, 'aria', 'skill1', null, 'kettle');
  assert.notEqual(notes[0].allyId, 'kettle');
});

test('Soft Verse heals only the picked bandmate', function () {
  var s = C.newGame(1, ['kettle', 'baton', 'aria']);
  s.heroes.forEach(function (h) { h.hp = 50; });
  var notes = C.beginHeroAction(s, 'aria', 'skill1', null, 'baton');
  C.applyNote(s, notes[0], 'great');
  assert.equal(C.findHero(s, 'baton').hp, 50 + C.healAmount(PW('aria', 'skill1'), 'great'));
  assert.equal(C.findHero(s, 'kettle').hp, 50);
  assert.equal(C.findHero(s, 'aria').hp, 50);
  assert.equal(C.suggestAlly(s, 'aria', 'skill1'), 'kettle'); // most hurt by share of max HP
});

test('Curtain Call can bring a downed bandmate back, then heals them', function () {
  var s = C.newGame(1, ['kettle', 'baton', 'aria']);
  s.sparks = 4;
  s.heroes[0].hp = 0;
  assert.equal(C.suggestAlly(s, 'aria', 'ult'), 'kettle');
  var notes = C.beginHeroAction(s, 'aria', 'ult', null, 'kettle');
  assert.deepEqual(C.applyNote(s, notes[0], 'miss'), []); // a miss revives nobody
  var ev = C.applyNote(s, notes[1], 'good');
  assert.equal(ev[0].type, 'revive');
  assert.equal(s.heroes[0].hp, 24); // 20% of 120
  C.applyNote(s, notes[2], 'perfect');
  assert.equal(s.heroes[0].hp, 24 + C.healAmount(PW('aria', 'ult'), 'perfect'));
});

test('Sanctuary Bells heals the band now and again at the start of the next two turns', function () {
  var s = C.newGame(1);
  s.sparks = 4;
  s.heroes.forEach(function (h) { h.hp = 50; });
  s.heroes[1].hp = 0; // no revive: that is Aria's ult
  var notes = C.beginHeroAction(s, 'chime', 'ult', null);
  notes.forEach(function (n) { n.grade = 'great'; C.applyNote(s, n, 'great'); });
  assert.equal(s.heroes[1].hp, 0);
  var ev = C.finishHeroAction(s, notes);
  var regen = ev.filter(function (e) { return e.type === 'regen'; });
  assert.equal(regen.length, 2);
  assert.equal(regen[0].amount, 8); // 7 * 1.2
  var hp = s.heroes[0].hp;
  var tick = C.startPlayerTurn(s).filter(function (e) { return e.type === 'heal'; });
  assert.equal(tick.length, 2);
  assert.equal(s.heroes[0].hp, hp + 8);
  C.startPlayerTurn(s);
  assert.equal(s.heroes[0].hp, hp + 16);
  assert.equal(C.startPlayerTurn(s).length, 0); // two turns only
  assert.equal(s.heroes[0].regen, null);
});

test('Earthshaker rattles every enemy: their next attack hits 40% softer, once', function () {
  var s = C.newGame(1);
  s.sparks = 4;
  var notes = C.beginHeroAction(s, 'kettle', 'ult', null);
  var half = Math.ceil(notes.length / 2);
  notes.forEach(function (n, i) { n.grade = i < half ? 'good' : 'miss'; });
  var ev = C.finishHeroAction(s, notes);
  assert.equal(ev.filter(function (e) { return e.type === 'weaken'; }).length, 2);
  var hits = C.buildEnemyPhrase(calm(s)).filter(function (n) { return !n.decoy; });
  hits.forEach(function (n) { assert.equal(n.raw, Math.round(13 * 0.6)); });
  C.startPlayerTurn(s);
  C.buildEnemyPhrase(calm(s)).forEach(function (n) { assert.equal(n.raw, 13); });
  // Under half the notes landed: no rattle.
  s.sparks = 4;
  notes = C.beginHeroAction(s, 'kettle', 'ult', null);
  notes.forEach(function (n, i) { n.grade = i < half - 1 ? 'good' : 'miss'; });
  assert.equal(C.finishHeroAction(s, notes).filter(function (e) { return e.type === 'weaken'; }).length, 0);
});

test('Hurricane Reel is a gale: every enemy takes it as Strong', function () {
  var s = C.newGame(1, ['reed', 'kettle', 'chime'], ['wisp', 'golem']);
  s.sparks = 4;
  var notes = C.beginHeroAction(s, 'reed', 'ult', null);
  var ev = C.applyNote(s, notes[0], 'great');
  var dmg = ev.filter(function (e) { return e.type === 'damage'; });
  assert.equal(dmg.length, 2);
  dmg.forEach(function (e) { assert.equal(e.edge, 'strong'); assert.equal(e.amount, C.noteDamage(PW('reed', 'ult'), 'great', 0, 1.5)); });
});

test('Mumblemoth dust hurts each enemy hit at the start of its next 3 turns', function () {
  var s = C.newGame(1, ['moth', 'kettle', 'chime']);
  var target = s.enemies[1];
  var notes = C.beginHeroAction(s, 'moth', 'skill1', target.uid);
  notes.forEach(function (n) { n.grade = 'great'; C.applyNote(s, n, 'great'); });
  var ev = C.finishHeroAction(s, notes);
  var dust = ev.filter(function (e) { return e.type === 'poison'; });
  assert.deepEqual(dust.map(function (e) { return e.id; }), [target.uid]);
  assert.equal(dust[0].amount, 8); // 7 * 1.2
  var hp = target.hp;
  [1, 2, 3].forEach(function (turn) {
    var tick = C.beginEnemyTurn(s);
    assert.deepEqual(tick.map(function (e) { return e.type + ':' + e.amount; }), ['damage:8'], 'turn ' + turn);
    assert.equal(target.hp, hp - 8 * turn);
  });
  assert.deepEqual(C.beginEnemyTurn(s), []);
  assert.equal(target.poison, null);
});

test('Lullaby Swarm dusts every enemy, and dust can finish one off', function () {
  var s = C.newGame(1, ['moth', 'kettle', 'chime']);
  s.sparks = 4;
  var notes = C.beginHeroAction(s, 'moth', 'ult', null);
  notes.forEach(function (n) { n.grade = 'perfect'; });
  assert.equal(C.finishHeroAction(s, notes).filter(function (e) { return e.type === 'poison'; }).length, 2);
  s.enemies[0].hp = 5;
  var ev = C.beginEnemyTurn(s);
  assert.ok(ev.some(function (e) { return e.type === 'ko' && e.id === s.enemies[0].uid; }));
  assert.equal(s.enemies[0].poison, null);
  // A stronger dose replaces a weaker one; a weaker one only resets the turns.
  assert.equal(s.enemies[1].poison.amount, 18);
  s.enemies[1].poison.turns = 1;
  s.heroes[0].acted = false;
  s.sparks = 1;
  notes = C.beginHeroAction(s, 'moth', 'skill1', s.enemies[1].uid);
  notes.forEach(function (n) { n.grade = 'good'; });
  C.finishHeroAction(s, notes);
  assert.deepEqual(s.enemies[1].poison, { amount: 18, turns: 3 });
});

test('Static Slug: Static Build earns up to 3 Sparks, Overload pours in every Spark left', function () {
  function g(hits, n) { var a = []; for (var i = 0; i < n; i++) a.push(i < hits ? 'perfect' : 'miss'); return a; }
  assert.deepEqual([1, 2, 3, 4].map(function (h) { return C.sparksEarned(3, g(h, 4)); }), [1, 2, 3, 3]);
  var s = C.newGame(1, ['slug', 'kettle', 'chime']);
  var notes = C.beginHeroAction(s, 'slug', 'skill1', s.enemies[0].uid);
  notes.forEach(function (n) { n.grade = 'great'; });
  assert.equal(C.finishHeroAction(s, notes)[0].amount, 3);
  assert.equal(s.sparks, 4); // 2 - 1 + 3
  s.sparks = 6;
  s.heroes[0].acted = false;
  notes = C.beginHeroAction(s, 'slug', 'ult', s.enemies[0].uid);
  assert.equal(s.sparks, 0);
  assert.equal(notes[0].power, PW('slug', 'ult') * 2); // (1 + 0.5 * 2 left over)
  var ev = C.finishHeroAction(s, notes);
  assert.deepEqual(ev[0], { type: 'overload', side: 'hero', id: 'slug', amount: 2 });
  s.sparks = 4;
  s.heroes[0].acted = false;
  assert.equal(C.beginHeroAction(s, 'slug', 'ult', s.enemies[0].uid)[0].power, PW('slug', 'ult'));
});

test('Tremble Wisp: Shatter grows 5% per note of combo, up to 30', function () {
  var s = C.newGame(1, ['wisp', 'kettle', 'chime']);
  s.sparks = 6;
  s.combo = 10;
  assert.equal(C.beginHeroAction(s, 'wisp', 'ult', s.enemies[0].uid)[0].power, PW('wisp', 'ult') * 1.5);
  s.heroes[0].acted = false;
  s.sparks = 4;
  s.combo = 80;
  assert.equal(C.beginHeroAction(s, 'wisp', 'ult', s.enemies[0].uid)[0].power, PW('wisp', 'ult') * 2.5);
  s.heroes[0].acted = false;
  s.sparks = 4;
  s.combo = 0;
  assert.equal(C.beginHeroAction(s, 'wisp', 'ult', s.enemies[0].uid)[0].power, PW('wisp', 'ult'));
});

test('Stone Wall: every enemy attack aims at the golem, for half damage, until the next turn', function () {
  var s = C.newGame(4, ['golem', 'kettle', 'chime'], ['slug', 'slug', 'slug']);
  s.sparks = 4;
  var notes = C.beginHeroAction(s, 'golem', 'ult', null);
  notes.forEach(function (n) { n.grade = 'great'; C.applyNote(s, n, 'great'); });
  var ev = C.finishHeroAction(s, notes);
  assert.deepEqual(ev[0], { type: 'taunt', side: 'hero', id: 'golem', amount: 50 });
  var golem = C.findHero(s, 'golem');
  var hits = C.buildEnemyPhrase(calm(s));
  hits.forEach(function (n) { assert.equal(n.heroId, 'golem'); });
  var hp = golem.hp;
  C.applyNote(s, hits[0], 'miss');
  assert.equal(golem.hp, hp - Math.round(18 * 0.5)); // slug vs golem: both Boom
  C.startPlayerTurn(s);
  assert.equal(golem.taunt, 0);
  // Under half the notes landed: no wall.
  s.sparks = 4;
  notes = C.beginHeroAction(s, 'golem', 'ult', null);
  notes.forEach(function (n, i) { n.grade = i < 2 ? 'good' : 'miss'; });
  assert.equal(C.finishHeroAction(s, notes)[0].type, 'fizzle');
  assert.equal(golem.taunt, 0);
});

test('Mirror Shake shields hit back at the attacker', function () {
  var s = C.newGame(1, ['tamba', 'reed', 'chime']);
  s.sparks = 4;
  var notes = C.beginHeroAction(s, 'tamba', 'ult', null);
  notes.forEach(function (n) { C.applyNote(s, n, 'perfect'); });
  var tamba = C.findHero(s, 'tamba');
  assert.equal(tamba.reflect, true);
  var moth = s.enemies[0];
  var ev = C.applyNote(s, { kind: 'block', attacker: moth.uid, heroId: 'tamba', raw: 13 }, 'miss');
  assert.equal(ev[0].soaked, 20);
  var back = ev.filter(function (e) { return e.type === 'damage'; })[0];
  assert.equal(back.id, moth.uid);
  assert.equal(moth.hp, 115 - 20);
  C.startPlayerTurn(s);
  assert.equal(tamba.reflect, false);
});

test('Sonic Boom stuns every enemy when all notes are Great or better', function () {
  var s = C.newGame(1, ['mira', 'reed', 'chime']);
  s.sparks = 4;
  var notes = C.beginHeroAction(s, 'mira', 'ult', null);
  notes.forEach(function (n) { n.grade = 'great'; });
  var ev = C.finishHeroAction(s, notes);
  assert.equal(ev.filter(function (e) { return e.type === 'stun'; }).length, 2);
  assert.equal(C.buildEnemyPhrase(s).length, 0);
});

test('Da Capo: the rest of the band plays again if half the notes land', function () {
  var s = C.newGame(1, ['kettle', 'reed', 'baton']);
  s.heroes.forEach(function (h) { h.acted = h.id !== 'baton'; });
  s.heroes[1].hp = 0; // downed heroes stay down
  s.sparks = 6;
  var notes = C.beginHeroAction(s, 'baton', 'ult', null);
  var half = Math.ceil(notes.length / 2);
  notes.forEach(function (n, i) { n.grade = i < half ? 'good' : 'miss'; });
  var ev = C.finishHeroAction(s, notes);
  assert.deepEqual(ev.map(function (e) { return e.type + ':' + e.id; }), ['encore:kettle']);
  assert.deepEqual(C.readyHeroes(s).map(function (h) { return h.id; }), ['kettle']);
  s.sparks = 4;
  s.heroes[0].acted = true; s.heroes[2].acted = false;
  notes = C.beginHeroAction(s, 'baton', 'ult', null);
  notes.forEach(function (n, i) { n.grade = i < half - 1 ? 'perfect' : 'miss'; });
  assert.equal(C.finishHeroAction(s, notes)[0].type, 'fizzle');
  assert.equal(C.readyHeroes(s).length, 0);
});

test('Lady Lull shifts element after each attack', function () {
  var s = C.newGame(3, null, ['lull', 'slug']);
  var lull = s.enemies[0];
  assert.equal(lull.element, 'twang');
  C.buildEnemyPhrase(s);
  assert.equal(lull.element, 'twang'); // still Twang while her notes play
  assert.deepEqual(C.settleShifts(s).map(function (e) { return e.uid; }), [lull.uid]);
  assert.equal(lull.element, 'breeze');
  C.buildEnemyPhrase(s);
  C.startPlayerTurn(s);
  assert.equal(lull.element, 'boom');
  assert.equal(s.enemies[1].element, 'boom'); // the slug never shifts
  // A stunned Lull skips her attack and keeps her element.
  lull.stunned = true;
  C.buildEnemyPhrase(s);
  C.startPlayerTurn(s);
  assert.equal(lull.element, 'boom');
});

test('enemy phrase: each enemy plays its own pattern, one after another', function () {
  var s = C.newGame(7);
  C.startWave(s, 1); // moth (flutter) + slug (off-beat)
  var notes = C.buildEnemyPhrase(calm(s));
  assert.deepEqual(notes.map(function (n) { return n.beat; }), [0, 0.5, 2.5, 3.5]);
  assert.equal(notes[0].lane, notes[1].lane); // flutter: same lane twice
  assert.notEqual(notes[2].lane, notes[3].lane);
  assert.ok(notes[0].tag.indexOf('FLUTTER') === 0);
  assert.equal(notes[1].tag, null);
  assert.ok(notes[2].tag.indexOf('OFF-BEAT') === 0);
  notes.forEach(function (n) {
    assert.equal(n.kind, 'block');
    assert.ok(C.findHero(s, n.heroId));
  });
  // each enemy aims all its notes at one hero
  assert.equal(notes[0].heroId, notes[1].heroId);
});

test('golem slams with a hold, wisp hits three in a row, Lady Lull feints', function () {
  var s = C.newGame(2);
  s.enemies = [{ uid: 'golem0', type: 'golem', hp: 10, maxHp: 10 }, { uid: 'wisp1', type: 'wisp', hp: 10, maxHp: 10 },
    { uid: 'lull2', type: 'lull', hp: 10, maxHp: 10 }];
  var notes = C.buildEnemyPhrase(calm(s));
  assert.equal(notes[0].hold, 2);
  // Each attack waits for the next half-bar: slam ends on beat 2, so the
  // wisp starts on 4, and Lull's feint on 6.
  assert.ok(Math.abs(notes[1].beat - 4) < 1e-9);
  assert.ok(Math.abs(notes[2].beat - 4.5) < 1e-9);
  assert.ok(Math.abs(notes[3].beat - 5) < 1e-9);
  var lull = notes.filter(function (n) { return n.attacker === 'lull2'; });
  assert.equal(lull[0].beat, 6);
  assert.equal(lull.filter(function (n) { return n.decoy; }).length, 2);
});

test('pattern parser reads taps, holds, decoys and fractions', function () {
  var p = C.parsePattern('0L 1.5R 2L:1.5 3Rx 2/3L');
  assert.deepEqual(p[0], { beat: 0, lane: 'L' });
  assert.deepEqual(p[1], { beat: 1.5, lane: 'R' });
  assert.deepEqual(p[2], { beat: 2, lane: 'L', hold: 1.5 });
  assert.deepEqual(p[3], { beat: 3, lane: 'R', decoy: true });
  assert.ok(Math.abs(p[4].beat - 2 / 3) < 1e-9);
  assert.throws(function () { C.parsePattern('0Q'); });
});

test('blocking reduces damage and can knock a hero out', function () {
  var s = C.newGame(3);
  var notes = C.buildEnemyPhrase(calm(s));
  var hero = C.findHero(s, notes[0].heroId);
  C.applyNote(s, notes[0], 'great');
  var mult = C.elementMult('breeze', C.HEROES[hero.id].element);
  assert.equal(hero.hp, hero.maxHp - C.blockedDamage(13 * mult, 'great'));
  hero.hp = 5;
  var ev = C.applyNote(s, Object.assign({}, notes[0], { heroId: hero.id }), 'miss');
  assert.equal(hero.hp, 0);
  assert.equal(ev[1].type, 'ko');
});

test('decoys: leaving one alone dodges, pressing it hurts in full', function () {
  var s = C.newGame(3);
  C.startWave(s, BOSS_WAVE);
  var decoy = C.buildEnemyPhrase(s).filter(function (n) { return n.decoy; })[0];
  var hero = C.findHero(s, decoy.heroId);
  var ev = C.applyNote(s, decoy, 'perfect');
  assert.equal(ev[0].type, 'dodge');
  assert.equal(hero.hp, hero.maxHp);
  ev = C.applyNote(s, decoy, 'miss');
  assert.equal(ev[0].fooled, true);
  assert.equal(hero.hp, hero.maxHp - Math.round(C.ENEMIES.lull.damage * C.elementMult('twang', C.HEROES[hero.id].element)));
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

test('choose your own party; invalid parties fall back to the default', function () {
  var s = C.newGame(1, ['brio', 'tamba', 'mira']);
  assert.deepEqual(s.heroes.map(function (h) { return h.id; }), ['brio', 'tamba', 'mira']);
  assert.deepEqual(C.newGame(1, ['brio', 'brio', 'mira']).heroes.map(function (h) { return h.id; }), C.DEFAULT_PARTY);
  assert.deepEqual(C.newGame(1, ['brio']).heroes.map(function (h) { return h.id; }), C.DEFAULT_PARTY);
  assert.equal(C.validParty(['kettle', 'nobody', 'mira']), false);
  C.ROSTER.forEach(function (id, i) {
    assert.ok(C.HEROES[id], id);
    assert.equal(C.ROSTER.indexOf(id), i, id + ' listed twice');
  });
  assert.deepEqual(Object.keys(C.HEROES).sort(), C.ROSTER.slice().sort());
});

test('Crescendo grows with each hit in a row and resets on a miss', function () {
  var s = C.newGame(1, ['brio', 'tamba', 'mira']);
  s.enemies[0].hp = s.enemies[0].maxHp = 9999;
  var notes = C.beginHeroAction(s, 'brio', 'skill2', s.enemies[0].uid);
  function hit(n, g) { return C.applyNote(s, n, g)[0].amount; }
  var d1 = hit(notes[0], 'perfect');
  var d2 = hit(notes[1], 'perfect');
  var d3 = hit(notes[2], 'perfect');
  assert.equal(d1, C.noteDamage(PW('brio', 'skill2'), 'perfect', 0, 1.5)); // Twang on a Breeze moth
  assert.ok(d2 > d1 && d3 > d2);
  hit(notes[3], 'miss');
  assert.equal(hit(notes[4], 'perfect'), d1);
});

test('Long Bow uses hold notes', function () {
  var s = C.newGame(1, ['brio', 'tamba', 'mira']);
  var notes = C.beginHeroAction(s, 'brio', 'basic', s.enemies[0].uid);
  assert.ok(notes.filter(function (n) { return n.hold > 0; }).length >= 2);
});

test('Shake Shield soaks enemy damage, then fades next turn', function () {
  var s = C.newGame(1, ['brio', 'tamba', 'mira']);
  var notes = C.beginHeroAction(s, 'tamba', 'skill2', null);
  notes.forEach(function (n) { C.applyNote(s, n, 'perfect'); });
  var wall = notes.length * C.healAmount(PW('tamba', 'skill2'), 'perfect');
  s.heroes.forEach(function (h) { assert.equal(h.shield, wall); });
  var hit = C.buildEnemyPhrase(calm(s))[0];
  var hero = C.findHero(s, hit.heroId);
  var ev = C.applyNote(s, hit, 'miss');
  var raw = C.blockedDamage(13 * C.elementMult('breeze', C.HEROES[hero.id].element), 'miss');
  assert.equal(ev[0].soaked, raw);
  assert.equal(hero.hp, hero.maxHp);
  assert.equal(hero.shield, wall - raw);
  assert.equal(ev.length, 1); // plain shields don't hit back
  C.startPlayerTurn(s);
  assert.equal(hero.shield, 0);
});

test('Stagger Blast stuns only when every note is Great or better', function () {
  var s = C.newGame(1, ['brio', 'tamba', 'mira']);
  var target = s.enemies[1];
  var notes = C.beginHeroAction(s, 'mira', 'skill2', target.uid);
  notes.forEach(function (n) { n.grade = 'great'; });
  notes[0].grade = 'good';
  assert.deepEqual(C.finishHeroAction(s, notes), []); // Skill 2 earns no Sparks
  notes[0].grade = 'perfect';
  var ev = C.finishHeroAction(s, notes);
  assert.equal(ev[0].type, 'stun');
  assert.equal(target.stunned, true);
  assert.deepEqual(C.stunnedSkippers(s).map(function (e) { return e.uid; }), [target.uid]);
  // The stunned enemy skips this enemy turn, then recovers.
  var phrase = C.buildEnemyPhrase(s);
  assert.ok(phrase.every(function (n) { return n.attacker !== target.uid; }));
  assert.equal(target.stunned, false);
  // Just recovered: a second clean blast is resisted.
  assert.equal(C.finishHeroAction(s, notes)[0].type, 'resist');
  assert.equal(target.stunned, false);
  assert.ok(C.buildEnemyPhrase(s).some(function (n) { return n.attacker === target.uid; }));
  // After attacking once it can be stunned again.
  assert.equal(C.finishHeroAction(s, notes)[0].type, 'stun');
});

test('finishHeroAction only reports Sparks for a plain basic', function () {
  var s = C.newGame(1);
  var notes = C.beginHeroAction(s, 'kettle', 'basic', s.enemies[0].uid);
  notes.forEach(function (n) { n.grade = 'perfect'; });
  assert.deepEqual(C.finishHeroAction(s, notes).map(function (e) { return e.type; }), ['sparks']);
});

test('custom lineups: 1 to 3 known foes, at most one boss', function () {
  assert.deepEqual(C.ENEMY_ORDER.slice().sort(), Object.keys(C.ENEMIES).sort());
  assert.equal(C.validFoes(['moth']), true);
  assert.equal(C.validFoes(['golem', 'golem', 'golem']), true);
  assert.equal(C.validFoes(['lull', 'slug', 'wisp']), true);
  assert.equal(C.validFoes([]), false);
  assert.equal(C.validFoes(['moth', 'moth', 'moth', 'moth']), false);
  assert.equal(C.validFoes(['lull', 'lull']), false);
  assert.equal(C.validFoes(['moth', 'nobody']), false);
  assert.equal(C.validFoes(undefined), false);
});

test('a custom battle is one fight at the tempo of its toughest foe', function () {
  var s = C.newGame(1, ['brio', 'tamba', 'mira'], ['wisp', 'moth']);
  assert.equal(s.custom, true);
  assert.deepEqual(s.enemies.map(function (e) { return e.uid; }), ['wisp0', 'moth1']);
  assert.equal(C.isLastWave(s), true);
  assert.deepEqual(C.currentWave(s), { bpm: 112, song: 2, enemies: ['wisp', 'moth'] }); // wisps arrive in wave 3
  assert.equal(C.currentWave(C.newGame(1, null, ['lull'])).bpm, 124);
  var twins = C.newGame(1, null, ['moth', 'moth']);
  assert.deepEqual(twins.enemies.map(function (e) { return e.uid; }), ['moth0', 'moth1']);
  // No lineup, or a bad one, means the campaign.
  var camp = C.newGame(1, null, ['lull', 'lull']);
  assert.equal(camp.custom, false);
  assert.equal(camp.waves.length, C.WAVES.length);
  assert.deepEqual(C.currentWave(camp), { bpm: 100, song: 0, enemies: ['moth', 'moth'] });
});

test('random lineups are always valid and cover every foe', function () {
  var rng = C.makeRng(5);
  var seen = {}, sizes = {};
  for (var i = 0; i < 300; i++) {
    var f = C.randomFoes(rng);
    assert.ok(C.validFoes(f), f.join('+'));
    sizes[f.length] = true;
    f.forEach(function (x) { seen[x] = true; });
  }
  assert.deepEqual(Object.keys(seen).sort(), C.ENEMY_ORDER.slice().sort());
  assert.deepEqual(Object.keys(sizes).sort(), ['1', '2', '3']);
});

test('Lady Lull fights alone in the last wave', function () {
  assert.deepEqual(C.WAVES[C.WAVES.length - 1].enemies, ['lull']);
  assert.ok(C.ENEMIES.lull.boss && C.ENEMIES.lull.phase2);
});

test('at half HP Lady Lull enters phase 2 once, and the tempo rises', function () {
  var s = C.newGame(3);
  C.startWave(s, BOSS_WAVE);
  var lull = s.enemies[0];
  var base = C.currentWave(s).bpm;
  var phaseEvents = function (ev) { return ev.filter(function (e) { return e.type === 'phase'; }); };
  lull.hp = Math.floor(lull.maxHp / 2) + 5;
  var note = { kind: 'hit', actor: 'kettle', target: 'one', targetUid: lull.uid, power: 2 };
  assert.equal(phaseEvents(C.applyNote(s, note, 'good')).length, 0); // still above half
  var ev = C.applyNote(s, Object.assign({}, note, { power: 10 }), 'perfect');
  assert.deepEqual(phaseEvents(ev), [{ type: 'phase', side: 'enemy', id: lull.uid, phase: C.PHASE_TWO }]);
  assert.equal(lull.phase, C.PHASE_TWO);
  assert.equal(C.currentWave(s).bpm, base + C.ENEMIES.lull.phase2.tempoUp);
  assert.equal(phaseEvents(C.applyNote(s, note, 'perfect')).length, 0); // only once
  // Once she falls the music goes back to the wave's tempo.
  lull.hp = 0;
  assert.equal(C.currentWave(s).bpm, base);
});

test('a hit that knocks Lady Lull out from above half gives no phase 2', function () {
  var s = C.newGame(3, null, ['lull']);
  var lull = s.enemies[0];
  lull.hp = Math.ceil(lull.maxHp / 2) + 1;
  var ev = C.applyNote(s, { kind: 'hit', actor: 'kettle', target: 'one', targetUid: lull.uid, power: 2000 }, 'perfect');
  assert.deepEqual(ev.map(function (e) { return e.type; }), ['damage', 'ko']);
});

test('phase 2: Grand Hush (hold in one lane, hits and a fake in the other) alternates with Feint', function () {
  var s = C.newGame(4, null, ['lull']);
  var lull = s.enemies[0];
  var feint = C.buildEnemyPhrase(s);
  assert.ok(feint[0].tag.indexOf('FEINT') === 0);
  C.startPlayerTurn(s);
  lull.hp = lull.maxHp / 2;
  C.applyNote(s, { kind: 'hit', actor: 'kettle', target: 'one', targetUid: lull.uid, power: 1 }, 'good');
  assert.equal(lull.phase, C.PHASE_TWO);
  var tags = [];
  for (var i = 0; i < 4; i++) {
    var notes = C.buildEnemyPhrase(s);
    tags.push(notes[0].tag.split(':')[0]);
    if (i === 0) {
      var hold = notes.filter(function (n) { return n.hold; });
      assert.equal(hold.length, 1);
      var others = notes.filter(function (n) { return !n.hold; });
      others.forEach(function (n) {
        assert.notEqual(n.lane, hold[0].lane);
        assert.ok(n.beat > hold[0].beat && n.beat < hold[0].beat + hold[0].hold);
      });
      assert.equal(others.filter(function (n) { return n.decoy; }).length, 1);
    }
    C.startPlayerTurn(s);
  }
  assert.deepEqual(tags, ['GRAND HUSH', 'FEINT', 'GRAND HUSH', 'FEINT']);
  // She keeps changing element in phase 2.
  assert.notEqual(lull.element, 'twang');
});

// ---- Foes with a hero kit -------------------------------------------------------

test('foes pick moves by their Sparks: the ult when they can afford it, else often Q', function () {
  var s = C.newGame(1, null, ['moth']);
  var moth = s.enemies[0];
  s.rng = function () { return 0.99; };
  s.foeSparks = 4;
  assert.equal(C.chooseFoeMove(s, moth), 'ult');
  s.foeSparks = 2;
  assert.equal(C.chooseFoeMove(s, moth), 'basic'); // the dice said no to W and E
  s.rng = function () { return 0; };
  assert.equal(C.chooseFoeMove(s, moth), 'skill2');
  s.foeSparks = 0;
  assert.equal(C.chooseFoeMove(s, moth), 'basic');
  // Support moves only when they would help.
  s = C.newGame(1, null, ['chime']);
  s.rng = function () { return 0; };
  s.foeSparks = 4;
  assert.notEqual(C.HEROES.chime.skills[C.chooseFoeMove(s, s.enemies[0])].kind, 'heal');
  s.enemies[0].hp = 10;
  assert.equal(C.chooseFoeMove(s, s.enemies[0]), 'ult');
});

test('a foe move that hits all aims at every hero, and a missed note leaves its dust', function () {
  var s = C.newGame(1, ['kettle', 'reed', 'chime'], ['moth']);
  s.rng = function () { return 0.99; };
  s.foeSparks = 4;
  var notes = C.buildEnemyPhrase(s);
  assert.equal(s.foeSparks, 0);
  assert.ok(notes[0].tag.indexOf('LULLABY SWARM') === 0);
  notes.forEach(function (n) { assert.equal(n.spread, true); assert.equal(n.move, 'ult'); });
  var before = s.heroes.map(function (h) { return h.hp; });
  var ev = C.applyNote(s, notes[0], 'miss');
  assert.equal(ev.filter(function (e) { return e.type === 'block' && e.amount > 0; }).length, 3);
  s.heroes.forEach(function (h, i) {
    assert.ok(h.hp < before[i]);
    assert.deepEqual(h.poison, { amount: Math.round(12 * 1.2), turns: 3 });
  });
  // A good block keeps the dust off.
  var s2 = C.newGame(1, ['kettle', 'reed', 'chime'], ['moth']);
  s2.rng = s.rng; s2.foeSparks = 4;
  C.applyNote(s2, C.buildEnemyPhrase(s2)[0], 'good');
  s2.heroes.forEach(function (h) { assert.ok(!h.poison); });
  // The dust ticks at the start of the band's turn.
  var hp = s.heroes[0].hp;
  ev = C.startPlayerTurn(s);
  assert.equal(ev.filter(function (e) { return e.type === 'damage' && e.grade === 'poison'; }).length, 3);
  assert.equal(s.heroes[0].hp, hp - Math.round(12 * 1.2));
});

test('a missed Sonic Boom note stuns: the hero sits out one turn, then plays', function () {
  var s = C.newGame(1, ['kettle', 'reed', 'aria'], ['mira']);
  s.rng = function () { return 0.99; };
  s.foeSparks = 4;
  var notes = C.buildEnemyPhrase(s);
  assert.ok(notes[0].status.stun);
  C.applyNote(s, notes[0], 'miss');
  s.heroes.forEach(function (h) { assert.equal(h.stunned, true); });
  var ev = C.startPlayerTurn(s);
  assert.equal(ev.filter(function (e) { return e.type === 'skip'; }).length, 3);
  assert.equal(C.readyHeroes(s).length, 0);
  // It can't stun the same hero two turns running.
  s.foeSparks = 4;
  C.applyNote(s, C.buildEnemyPhrase(s)[0], 'miss');
  s.heroes.forEach(function (h) { assert.ok(!h.stunned); });
  C.startPlayerTurn(s);
  assert.equal(C.readyHeroes(s).length, 3);
});

test('foes earn Sparks from Q notes that get through, not from clean blocks', function () {
  var s = calm(C.newGame(1, null, ['slug']));
  var notes = C.buildEnemyPhrase(s);
  notes.forEach(function (n) { C.applyNote(s, n, 'perfect'); });
  assert.deepEqual(C.finishEnemyPhrase(s, notes), []);
  assert.equal(s.foeSparks, 0);
  notes = C.buildEnemyPhrase(s);
  notes.forEach(function (n) { C.applyNote(s, n, 'good'); });
  assert.deepEqual(C.finishEnemyPhrase(s, notes), [{ type: 'sparks', side: 'enemy', id: s.enemies[0].uid, amount: 2 }]);
  assert.equal(s.foeSparks, 2);
});

test('foe support moves: heal, shield and mirror, Stone Wall, Da Capo', function () {
  // Chime heals a hurt teammate at once; nothing to block from it.
  var s = C.newGame(1, null, ['chime', 'slug']);
  s.rng = function () { return 0; };
  s.foeSparks = 4;
  s.enemies[1].hp = 20;
  var notes = C.buildEnemyPhrase(s);
  assert.ok(s.casts.some(function (c) { return c.type === 'heal' && c.id === s.enemies[1].uid && c.amount > 0; }));
  assert.ok(notes.every(function (n) { return n.attacker !== s.enemies[0].uid; }));
  assert.ok(s.enemies[1].regen);

  // Tamba's Mirror Shake: hits soak into the shield and bounce back.
  s = C.newGame(1, ['kettle', 'reed', 'chime'], ['tamba']);
  s.rng = function () { return 0.99; };
  s.foeSparks = 4;
  C.buildEnemyPhrase(s);
  var tamba = s.enemies[0];
  assert.ok(tamba.shield > 0 && tamba.reflect);
  C.startPlayerTurn(s);
  var kettle = C.findHero(s, 'kettle');
  var hp = tamba.hp, shield = tamba.shield;
  var ev = C.applyNote(s, { kind: 'hit', actor: 'kettle', target: 'one', targetUid: tamba.uid, power: 10 }, 'perfect');
  assert.ok(ev.some(function (e) { return e.type === 'soak'; }));
  assert.ok(tamba.shield < shield);
  assert.ok(kettle.hp < kettle.maxHp);
  assert.ok(tamba.hp <= hp);
  C.beginEnemyTurn(s);
  assert.equal(tamba.shield, 0);

  // Golem's Stone Wall pulls single hits onto itself, for half.
  s = C.newGame(1, ['kettle', 'reed', 'chime'], ['golem', 'moth']);
  s.rng = function () { return 0.99; };
  s.foeSparks = 4;
  C.buildEnemyPhrase(s);
  var golem = s.enemies[0], moth = s.enemies[1];
  assert.equal(golem.taunt, 0.5);
  C.applyNote(s, { kind: 'hit', actor: 'kettle', target: 'one', targetUid: moth.uid, power: 10 }, 'great');
  assert.equal(moth.hp, moth.maxHp);
  assert.ok(golem.hp < golem.maxHp);

  // Baton's Da Capo: every teammate who played plays its Q a second time.
  s = C.newGame(1, null, ['lull', 'baton']);
  s.rng = function () { return 0.99; };
  s.foeSparks = 4;
  notes = C.buildEnemyPhrase(s);
  var feint = C.ENEMIES.lull.attack.pattern.length;
  assert.ok(s.casts.some(function (c) { return c.type === 'encore-call' && c.id === s.enemies[1].uid; }));
  assert.equal(notes.filter(function (n) { return n.attacker === s.enemies[0].uid; }).length, 2 * feint);
  assert.equal(notes.filter(function (n) { return n.attacker === s.enemies[1].uid; }).length, 0);
});

test('every foe attack in a turn starts on a half-bar of the music', function () {
  var attacks = 0;
  for (var seed = 1; seed <= 30; seed++) {
    for (var w = 0; w < C.WAVES.length; w++) {
      var s = C.newGame(seed);
      C.startWave(s, w);
      s.foeSparks = 3;
      C.buildEnemyPhrase(s).forEach(function (n) {
        if (!n.tag) return; // the first note of each attack carries its tell
        attacks++;
        assert.equal(Math.floor(n.beat) % 2, 0, 'attack starts on beat ' + n.beat);
      });
    }
  }
  assert.ok(attacks > 300);
});

// Every chart a player can meet: hero moves, and the foes' own attacks.
function charts() {
  var all = [];
  C.ROSTER.forEach(function (id) {
    C.SKILL_KEYS.forEach(function (key) { all.push({ name: id + ' ' + key, key: key, pattern: C.HEROES[id].skills[key].pattern }); });
  });
  Object.keys(C.ENEMIES).forEach(function (id) {
    all.push({ name: 'foe ' + id, key: 'foe', pattern: C.ENEMIES[id].attack.pattern });
    if (C.ENEMIES[id].phase2) all.push({ name: 'foe ' + id + ' 2', key: 'foe', pattern: C.ENEMIES[id].phase2.attack.pattern });
  });
  return all;
}

test('charts sit on the song\'s beat: eighths, and a sixteenth only as a step into the next beat', function () {
  charts().forEach(function (c) {
    var pat = c.pattern.slice().sort(function (a, b) { return a.beat - b.beat; });
    var on = 0;
    pat.forEach(function (p, i) {
      var part = p.beat % 1;
      if (part === 0) on++;
      assert.ok(part === 0 || part === 0.5 || part === 0.75, c.name + ' is off the beat at ' + p.beat);
      if (part === 0.75) {
        assert.ok(c.key !== 'basic', c.name + ' is too quick');
        assert.ok(pat[i + 1] && pat[i + 1].beat === p.beat + 0.25, c.name + ': the quick note at ' + p.beat + ' leads nowhere');
      }
    });
    if (c.key !== 'foe') {
      assert.equal(pat[0].beat, 0, c.name + ' starts on the bar');
      assert.ok(on / pat.length >= 0.4, c.name + ' has few notes on the beat: ' + on + ' of ' + pat.length);
    }
  });
});

test('F goes with the kick and J with the snare, more often than not', function () {
  var right = 0, all = 0;
  charts().forEach(function (c) {
    if (c.key === 'foe') return;
    c.pattern.forEach(function (p) {
      if (p.beat % 1) return;
      all++;
      if ((p.beat % 2 === 0) === (p.lane === 'L')) right++;
    });
  });
  assert.ok(right / all > 0.6, right + ' of ' + all);
});

test('charts stay readable: no chords, no note inside its own lane\'s hold, two bars at most', function () {
  charts().forEach(function (c) {
    var pat = c.pattern.slice().sort(function (a, b) { return a.beat - b.beat; });
    pat.forEach(function (p, i) {
      assert.ok(p.beat + (p.hold || 0) <= (c.key === 'basic' || c.key === 'skill1' ? 5 : 8), c.name + ' is too long');
      if (i > 0) assert.ok(p.beat - pat[i - 1].beat >= 0.25, c.name + ' notes too close at ' + p.beat);
      pat.forEach(function (o) {
        if (o === p || !o.hold || o.lane !== p.lane) return;
        assert.ok(p.beat < o.beat || p.beat >= o.beat + o.hold, c.name + ' note inside a hold at ' + p.beat);
      });
    });
  });
});

test('the cheap moves keep you busy: a Basic has at least 7 notes, a Skill 1 at least 8 and a quick one', function () {
  C.ROSTER.forEach(function (id) {
    var k = C.HEROES[id].skills;
    assert.ok(k.basic.pattern.length >= 7, id + ' basic');
    assert.ok(k.skill1.pattern.length >= 8 && k.skill1.pattern.length > k.basic.pattern.length, id + ' skill1');
    assert.ok(k.skill1.pattern.some(function (p) { return p.beat % 1 === 0.75; }), id + ' skill1 has a quick note');
    // Both hands work, and no key more than three times in a row.
    ['basic', 'skill1'].forEach(function (key) {
      var lanes = k[key].pattern.map(function (p) { return p.lane; }).join('');
      assert.ok(!/LLLL|RRRR/.test(lanes), id + ' ' + key + ' ' + lanes);
      assert.ok(Math.min(lanes.split('L').length, lanes.split('R').length) - 1 >= 3, id + ' ' + key + ' uses one hand');
    });
  });
});

test('Skill 2 and the Ultimate are harder than the Basic: more notes, and quick ones', function () {
  function real(sk) { return sk.pattern.filter(function (p) { return !p.decoy; }).length; }
  function quick(sk) {
    return sk.pattern.some(function (p) { var e = p.beat * 2; return Math.abs(e - Math.round(e)) > 1e-9; });
  }
  C.ROSTER.forEach(function (id) {
    var k = C.HEROES[id].skills;
    ['skill2', 'ult'].forEach(function (key) {
      assert.ok(real(k[key]) > real(k.basic), id + ' ' + key + ' should have more notes than its basic');
      assert.ok(quick(k[key]), id + ' ' + key + ' should have quick notes');
    });
  });
});

test('a saved run comes back as the start of the next wave, like nextWave', function () {
  var s = C.newGame(1, ['brio', 'tamba', 'aria']);
  s.wave = 2;
  s.heroes[0].hp = 40;
  s.heroes[1].hp = 0;
  s.sparks = 5;
  s.bestCombo = 31;
  s.stats.perfect = 12;
  var back = C.loadRun(JSON.parse(JSON.stringify(C.saveRun(s))), 1);
  C.nextWave(s);
  assert.equal(back.wave, 3);
  assert.deepEqual(back.heroes.map(function (h) { return [h.id, h.hp]; }), s.heroes.map(function (h) { return [h.id, h.hp]; }));
  assert.deepEqual(back.enemies, s.enemies);
  assert.equal(back.sparks, 5);
  assert.equal(back.bestCombo, 31);
  assert.equal(back.stats.perfect, 12);
});

test('a fight can be saved at any point of it and comes back exactly the same', function () {
  // Fight with a fixed, mixed set of grades and compare after every move.
  var GRADES = ['perfect', 'great', 'miss', 'good', 'perfect', 'great', 'perfect'];
  var MARKS = ['acted', 'satOut', 'stunned', 'stunImmune', 'shield', 'reflect', 'buff', 'regen', 'taunt', 'weak', 'poison', 'hp', 'element', 'phase'];
  function view(s) {
    function one(u) { var o = {}; MARKS.forEach(function (k) { o[k] = u[k] || 0; }); return o; }
    return { wave: s.wave, sparks: s.sparks, foeSparks: s.foeSparks, combo: s.combo, best: s.bestCombo, stats: Object.assign({}, s.stats), heroes: s.heroes.map(one), foes: s.enemies.map(one) };
  }
  var checks = 0, seen = {};
  function check(s) {
    if (C.partyDown(s) || C.waveCleared(s)) { assert.equal(C.saveBattle(s), null); return; }
    var back = C.loadRun(JSON.parse(JSON.stringify(C.saveBattle(s))), 1);
    assert.ok(back, 'refused');
    assert.deepEqual(view(back), view(s));
    checks++;
    s.heroes.concat(s.enemies).forEach(function (u) { MARKS.forEach(function (k) { if (u[k]) seen[k] = true; }); if (u.hp <= 0) seen.fallen = true; });
  }
  function play(s, notes, finish) {
    notes.forEach(function (n, i) { n.grade = GRADES[(i + s.stats.great) % GRADES.length]; C.applyNote(s, n, n.grade); });
    finish(s, notes);
  }
  for (var seed = 1; seed <= 24; seed++) {
    var party = [0, 1, 2].map(function (i) { return C.ROSTER[(seed * 5 + i * (1 + seed % 3)) % 12]; });
    if (!C.validParty(party)) continue;
    var s = C.newGame(seed, party);
    C.startWave(s, seed % C.WAVES.length);
    for (var turn = 0; turn < 8 && !C.partyDown(s) && !C.waveCleared(s); turn++) {
      s.sparks = C.SPARK_MAX;
      C.readyHeroes(s).forEach(function (h, i) {
        if (C.waveCleared(s) || h.hp <= 0) return;
        check(s);
        var key = C.SKILL_KEYS[(turn + i + seed) % 4];
        if (!C.canUse(s, h.id, key)) key = 'basic';
        play(s, C.beginHeroAction(s, h.id, key, C.livingEnemies(s)[0].uid, null) || [], C.finishHeroAction);
      });
      check(s);
      if (C.waveCleared(s)) break;
      C.beginEnemyTurn(s);
      if (C.waveCleared(s)) break;
      s.foeSparks = C.SPARK_MAX; // so they use every move they have
      play(s, C.buildEnemyPhrase(s), C.finishEnemyPhrase);
      if (turn % 3 === 1) s.heroes[2].stunned = true;
      C.startPlayerTurn(s);
      if (turn % 3 === 0 && !C.waveCleared(s)) C.livingEnemies(s)[0].stunned = true;
      check(s);
    }
  }
  assert.ok(checks > 200, 'only ' + checks);
  MARKS.concat('fallen').forEach(function (k) { assert.ok(seen[k], 'never saw ' + k); });
});

test('a damaged fight in a save is refused', function () {
  var good = JSON.stringify(C.saveBattle(C.newGame(1)));
  assert.ok(C.loadRun(JSON.parse(good)));
  [function (r) { r.battle = 5; }, function (r) { r.battle.combo = -1; }, function (r) { r.battle.foeSparks = 99; },
    function (r) { r.battle.heroes.pop(); }, function (r) { r.battle.foes = null; }, function (r) { r.battle.foes.push({}); },
    function (r) { r.battle.foes[0] = null; }, function (r) { r.battle.foes[0].hp = 1e6; }, function (r) { r.battle.foes[0].element = 'x'; },
    function (r) { r.battle.heroes[0].shield = 'a'; }, function (r) { r.battle.heroes[0].buff = 50; },
    function (r) { r.battle.heroes[1].poison = { amount: 5 }; }, function (r) { r.battle.heroes[1].regen = 7; },
    function (r) { r.hp = [0, 0, 0]; }, function (r) { r.battle.foes.forEach(function (f) { f.hp = 0; }); }].forEach(function (spoil, i) {
    var run = JSON.parse(good);
    spoil(run);
    assert.equal(C.loadRun(run), null, 'case ' + i);
  });
});

test('custom battles and a won campaign are not saved', function () {
  assert.equal(C.saveRun(C.newGame(1, null, ['moth'])), null);
  assert.equal(C.saveBattle(C.newGame(1, null, ['moth'])), null);
  var s = C.newGame(1);
  s.wave = BOSS_WAVE;
  assert.equal(C.saveRun(s), null);
});

test('a damaged or made-up save is refused', function () {
  var good = C.saveRun(C.newGame(1));
  assert.ok(C.loadRun(good));
  [null, 7, {}, { wave: 99 }, { wave: 1.5 }, { wave: -1 }, { party: ['kettle'] }, { party: ['kettle', 'reed', 'nobody'] },
    { hp: [1, 1] }, { hp: [1, 1, 9999] }, { hp: [1, 1, 0] }, { hp: [1, 1, 'x'] }, { sparks: 99 }, { sparks: null }].forEach(function (bad) {
    var run = bad && typeof bad === 'object' && Object.keys(bad).length ? Object.assign({}, good, bad) : bad;
    assert.equal(C.loadRun(run), null, JSON.stringify(bad));
  });
});

test('nothing stays on a fallen foe, so a revive brings it back clean', function () {
  var s = C.newGame(1, null, ['mira', 'aria']);
  var e = s.enemies[0];
  e.poison = { amount: 9999, turns: 3 }; e.stunned = true; e.weak = 0.4; e.buff = 0.4; e.regen = { amount: 5, turns: 2 }; e.taunt = 0.5;
  C.beginEnemyTurn(s);
  assert.equal(e.hp, 0);
  assert.deepEqual([e.poison, e.regen, e.stunned, e.weak, e.buff, e.taunt, e.shield], [null, null, false, 0, 0, 0, 0]);
});

test('a foe\'s Stone Wall takes the stun and the dust of a single hit too', function () {
  [['mira', 'skill2', 'stunned'], ['moth', 'skill1', 'poison']].forEach(function (c) {
    var s = C.newGame(1, [c[0], 'reed', 'chime'], ['kettle', 'golem']);
    s.sparks = 6;
    s.enemies[1].taunt = 0.5;
    var notes = C.beginHeroAction(s, c[0], c[1], s.enemies[0].uid);
    notes.forEach(function (n) { n.grade = 'perfect'; C.applyNote(s, n, 'perfect'); });
    C.finishHeroAction(s, notes);
    assert.ok(!s.enemies[0][c[2]], c[2] + ' slipped past the wall');
    assert.ok(s.enemies[1][c[2]]);
    assert.equal(s.enemies[0].hp, s.enemies[0].maxHp);
  });
});

test('Da Capo is for those who played: a stunned hero still sits out', function () {
  var s = C.newGame(1, ['kettle', 'reed', 'baton']);
  s.heroes[0].stunned = true;
  C.startPlayerTurn(s);
  s.sparks = 6;
  s.heroes[1].acted = true;
  var notes = C.beginHeroAction(s, 'baton', 'ult', s.enemies[0].uid);
  notes.forEach(function (n) { n.grade = 'perfect'; C.applyNote(s, n, 'perfect'); });
  C.finishHeroAction(s, notes);
  assert.equal(s.heroes[0].acted, true);
  assert.equal(s.heroes[1].acted, false);
  C.startPlayerTurn(s);
  assert.equal(s.heroes[0].acted, false); // back the turn after
});
