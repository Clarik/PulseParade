/*
 * Combat rules: heroes, enemies, waves, beat patterns and damage math.
 * Pure state and functions, no DOM or audio. Works as a classic browser
 * script (window.Combat) and as a Node module (for tests).
 *
 * Grades come from Rhythm.grade: 'perfect' | 'great' | 'good' | 'miss'.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Combat = api;
})(this, function () {
  'use strict';

  // How much of a skill's power lands for each grade.
  var HIT_MULT = { perfect: 1.5, great: 1.2, good: 0.8, miss: 0 };
  // How much of an enemy hit you still take after a block.
  var BLOCK_TAKEN = { perfect: 0, great: 0.25, good: 0.6, miss: 1 };
  // Groove meter gain per graded note.
  var GROOVE_GAIN = { perfect: 6, great: 4, good: 2, miss: 0 };
  var GROOVE_MAX = 100;
  var COMBO_STEP = 0.03; // +3% damage per note of combo ...
  var COMBO_CAP = 10;    // ... up to +30%
  var REVIVE_FRACTION = 0.3;
  var WAVE_HEAL_FRACTION = 0.3;

  // Patterns use beats from the phrase start; lane 'L' = F key, 'R' = J key.
  function P(str) {
    // "0L 1L 2R 3L" -> [{beat:0,lane:'L'}, ...]
    return str.split(' ').map(function (tok) {
      return { beat: parseFloat(tok), lane: tok.slice(-1) };
    });
  }

  var HEROES = {
    kettle: {
      name: 'Kettle', role: 'Drummer', maxHp: 120, color: '#e8843c',
      skills: {
        attack: { name: 'Thump', kind: 'hit', target: 'one', power: 10, cost: 0, pattern: P('0L 1L 2R 3L') },
        special: { name: 'Thunder Roll', kind: 'hit', target: 'one', power: 12, cost: 50, pattern: P('0L 0.5L 1R 1.5R 2L 2.5R 3L 3.5R') }
      }
    },
    reed: {
      name: 'Reed', role: 'Piper', maxHp: 95, color: '#4fb39a',
      skills: {
        attack: { name: 'Gust Trill', kind: 'hit', target: 'all', power: 5, cost: 0, pattern: P('0R 0.5R 1L 2R 2.5R 3L') },
        special: { name: 'Echo Storm', kind: 'hit', target: 'all', power: 8, cost: 50, pattern: P('0L 0.5R 1L 1.5R 2L 2.5R 3L 3.5L') }
      }
    },
    chime: {
      name: 'Chime', role: 'Bell keeper', maxHp: 100, color: '#b57ee0',
      skills: {
        attack: { name: 'Ding', kind: 'hit', target: 'one', power: 7, cost: 0, pattern: P('0L 1R 2L 3R') },
        special: { name: 'Soothing Peal', kind: 'heal', target: 'all', power: 6, cost: 50, pattern: P('0L 1L 2R 2.5R 3L') }
      }
    }
  };
  var HERO_ORDER = ['kettle', 'reed', 'chime'];

  var ENEMIES = {
    moth: { name: 'Mumblemoth', maxHp: 90, hits: 1, damage: 22, color: '#7d8bb0', size: 0.8 },
    slug: { name: 'Static Slug', maxHp: 140, hits: 2, damage: 16, color: '#8fae5a', size: 0.9 },
    golem: { name: 'Mute Golem', maxHp: 280, hits: 1, damage: 38, color: '#8a8378', size: 1.2 },
    lull: { name: 'Lady Lull', maxHp: 650, hits: 3, damage: 24, color: '#5b4a8a', size: 1.4, boss: true }
  };

  var WAVES = [
    { bpm: 100, enemies: ['moth', 'moth'] },
    { bpm: 106, enemies: ['moth', 'slug'] },
    { bpm: 112, enemies: ['slug', 'moth', 'slug'] },
    { bpm: 118, enemies: ['golem', 'moth', 'moth'] },
    { bpm: 124, enemies: ['lull', 'slug'] }
  ];

  // Small seeded random generator so enemy turns can be tested.
  function makeRng(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---- Math ---------------------------------------------------------------

  function comboBonus(combo) {
    return 1 + Math.min(combo, COMBO_CAP) * COMBO_STEP;
  }

  // Damage one attack note deals to one enemy.
  function noteDamage(power, grade, combo) {
    return Math.round(power * HIT_MULT[grade] * comboBonus(combo || 0));
  }

  // HP one heal note restores to one hero.
  function healAmount(power, grade) {
    return Math.round(power * HIT_MULT[grade]);
  }

  // Damage a hero takes from one enemy hit after blocking.
  function blockedDamage(raw, grade) {
    return Math.round(raw * BLOCK_TAKEN[grade]);
  }

  // ---- State ----------------------------------------------------------------

  function makeHero(id) {
    var d = HEROES[id];
    return { id: id, name: d.name, hp: d.maxHp, maxHp: d.maxHp, acted: false };
  }

  function makeEnemy(type, index) {
    var d = ENEMIES[type];
    return { uid: type + index, type: type, name: d.name, hp: d.maxHp, maxHp: d.maxHp };
  }

  function newGame(seed) {
    var state = {
      wave: 0,
      heroes: HERO_ORDER.map(makeHero),
      enemies: [],
      groove: 0,
      combo: 0,
      bestCombo: 0,
      stats: { perfect: 0, great: 0, good: 0, miss: 0 },
      rng: makeRng(seed === undefined ? Date.now() : seed)
    };
    startWave(state, 0);
    return state;
  }

  function startWave(state, index) {
    state.wave = index;
    state.enemies = WAVES[index].enemies.map(makeEnemy);
    startPlayerTurn(state);
  }

  function alive(c) { return c.hp > 0; }
  function livingHeroes(state) { return state.heroes.filter(alive); }
  function livingEnemies(state) { return state.enemies.filter(alive); }
  function waveCleared(state) { return livingEnemies(state).length === 0; }
  function partyDown(state) { return livingHeroes(state).length === 0; }
  function isLastWave(state) { return state.wave === WAVES.length - 1; }

  function startPlayerTurn(state) {
    state.heroes.forEach(function (h) { h.acted = false; });
  }

  // Heroes who can still act this turn.
  function readyHeroes(state) {
    return state.heroes.filter(function (h) { return alive(h) && !h.acted; });
  }

  function canUse(state, heroId, skillKey) {
    var hero = findHero(state, heroId);
    var skill = HEROES[heroId].skills[skillKey];
    return !!hero && alive(hero) && !hero.acted && state.groove >= skill.cost;
  }

  // Between waves: downed heroes get back up, everyone heals a bit.
  function nextWave(state) {
    state.heroes.forEach(function (h) {
      if (h.hp <= 0) h.hp = Math.round(h.maxHp * REVIVE_FRACTION);
      else h.hp = Math.min(h.maxHp, h.hp + Math.round(h.maxHp * WAVE_HEAL_FRACTION));
    });
    startWave(state, state.wave + 1);
  }

  function findHero(state, id) {
    for (var i = 0; i < state.heroes.length; i++) if (state.heroes[i].id === id) return state.heroes[i];
    return null;
  }

  function findEnemy(state, uid) {
    for (var i = 0; i < state.enemies.length; i++) if (state.enemies[i].uid === uid) return state.enemies[i];
    return null;
  }

  // ---- Phrases --------------------------------------------------------------

  // Start a hero action: spend groove, mark acted, return the beat pattern.
  function beginHeroAction(state, heroId, skillKey, targetUid) {
    if (!canUse(state, heroId, skillKey)) return null;
    var skill = HEROES[heroId].skills[skillKey];
    state.groove -= skill.cost;
    findHero(state, heroId).acted = true;
    return skill.pattern.map(function (p) {
      return {
        beat: p.beat, lane: p.lane, kind: skill.kind, actor: heroId,
        target: skill.target, targetUid: targetUid, power: skill.power
      };
    });
  }

  // Enemy turn: one block note per enemy hit, one beat apart, random lanes
  // and random living hero targets.
  function buildEnemyPhrase(state) {
    var notes = [];
    var beat = 0;
    livingEnemies(state).forEach(function (e) {
      var d = ENEMIES[e.type];
      for (var i = 0; i < d.hits; i++) {
        var heroes = livingHeroes(state);
        var target = heroes[Math.floor(state.rng() * heroes.length)];
        notes.push({
          beat: beat, lane: state.rng() < 0.5 ? 'L' : 'R', kind: 'block',
          attacker: e.uid, heroId: target ? target.id : null, raw: d.damage
        });
        beat += 1;
      }
    });
    return notes;
  }

  // Apply one judged note to the battle. Returns events for the UI:
  // {type:'damage'|'heal'|'ko'|'block', id, amount}
  function applyNote(state, note, grade) {
    var events = [];
    state.stats[grade] += 1;
    if (grade === 'miss') state.combo = 0;
    else {
      state.combo += 1;
      if (state.combo > state.bestCombo) state.bestCombo = state.combo;
    }
    var gain = GROOVE_GAIN[grade];
    if (note.kind === 'block') gain = grade === 'perfect' ? 3 : 0;
    state.groove = Math.min(GROOVE_MAX, state.groove + gain);

    if (note.kind === 'hit') {
      var targets;
      if (note.target === 'all') targets = livingEnemies(state);
      else {
        var t = findEnemy(state, note.targetUid);
        // If the chosen enemy already fell, the hit goes to the next one.
        if (!t || !alive(t)) t = livingEnemies(state)[0];
        targets = t ? [t] : [];
      }
      // Combo counted before this note, so the first note gets no bonus.
      var combo = grade === 'miss' ? 0 : state.combo - 1;
      targets.forEach(function (e) {
        var dmg = Math.min(e.hp, noteDamage(note.power, grade, combo));
        e.hp -= dmg;
        events.push({ type: 'damage', side: 'enemy', id: e.uid, amount: dmg, grade: grade });
        if (e.hp <= 0) events.push({ type: 'ko', side: 'enemy', id: e.uid });
      });
    } else if (note.kind === 'heal') {
      livingHeroes(state).forEach(function (h) {
        var amt = Math.min(h.maxHp - h.hp, healAmount(note.power, grade));
        h.hp += amt;
        events.push({ type: 'heal', side: 'hero', id: h.id, amount: amt, grade: grade });
      });
    } else if (note.kind === 'block') {
      var attacker = findEnemy(state, note.attacker);
      if (!attacker || !alive(attacker)) return events;
      var hero = findHero(state, note.heroId);
      if (!hero || !alive(hero)) hero = livingHeroes(state)[0];
      if (!hero) return events;
      var taken = Math.min(hero.hp, blockedDamage(note.raw, grade));
      hero.hp -= taken;
      events.push({ type: 'block', side: 'hero', id: hero.id, amount: taken, grade: grade, attacker: attacker.uid });
      if (hero.hp <= 0) events.push({ type: 'ko', side: 'hero', id: hero.id });
    }
    return events;
  }

  return {
    HIT_MULT: HIT_MULT, BLOCK_TAKEN: BLOCK_TAKEN, GROOVE_GAIN: GROOVE_GAIN, GROOVE_MAX: GROOVE_MAX,
    HEROES: HEROES, HERO_ORDER: HERO_ORDER, ENEMIES: ENEMIES, WAVES: WAVES,
    makeRng: makeRng, comboBonus: comboBonus, noteDamage: noteDamage,
    healAmount: healAmount, blockedDamage: blockedDamage,
    newGame: newGame, startWave: startWave, nextWave: nextWave, startPlayerTurn: startPlayerTurn,
    livingHeroes: livingHeroes, livingEnemies: livingEnemies, readyHeroes: readyHeroes,
    waveCleared: waveCleared, partyDown: partyDown, isLastWave: isLastWave,
    canUse: canUse, findHero: findHero, findEnemy: findEnemy,
    beginHeroAction: beginHeroAction, buildEnemyPhrase: buildEnemyPhrase, applyNote: applyNote
  };
});
