/*
 * Combat rules: heroes, enemies, waves, beat patterns and damage math.
 * Pure state and functions, no DOM or audio. Works as a classic browser
 * script (window.Combat) and as a Node module (for tests).
 *
 * Grades come from Rhythm: 'perfect' | 'great' | 'good' | 'miss'.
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

  // Three elements in a cycle: each one beats the next.
  //   Boom (drums) drowns out Twang (strings),
  //   Twang (strings) cuts through Breeze (winds),
  //   Breeze (winds) carries Boom away.
  var ELEMENTS = {
    boom: { name: 'Boom', color: '#ff7a45', beats: 'twang' },
    twang: { name: 'Twang', color: '#c58cff', beats: 'breeze' },
    breeze: { name: 'Breeze', color: '#5fd4c0', beats: 'boom' }
  };
  var ELEMENT_ORDER = ['boom', 'twang', 'breeze'];
  var ADVANTAGE = 1.5;
  var DISADVANTAGE = 0.75;

  // Damage multiplier when `att` hits `def`.
  function elementMult(att, def) {
    if (!att || !def || !ELEMENTS[att] || !ELEMENTS[def]) return 1;
    if (ELEMENTS[att].beats === def) return ADVANTAGE;
    if (ELEMENTS[def].beats === att) return DISADVANTAGE;
    return 1;
  }

  // 'strong', 'weak' or null, for the popup.
  function elementEdge(att, def) {
    var m = elementMult(att, def);
    return m > 1 ? 'strong' : m < 1 ? 'weak' : null;
  }

  // Beat patterns as text, one token per note:
  //   "1.5R"  tap on beat 1.5 in the right lane (L = F key, R = J key)
  //   "0L:2"  hold from beat 0 for 2 beats
  //   "1Lx"   decoy (a fake note: let it pass)
  //   "2/3L"  beats can be fractions, for triplets
  function P(str) {
    return str.split(' ').map(function (tok) {
      var m = /^([\d.]+)(?:\/(\d+))?([LR])(?::([\d.]+))?(x)?$/.exec(tok);
      if (!m) throw new Error('bad pattern token: ' + tok);
      var note = { beat: parseFloat(m[1]) / (m[2] ? parseInt(m[2], 10) : 1), lane: m[3] };
      if (m[4]) note.hold = parseFloat(m[4]);
      if (m[5]) note.decoy = true;
      return note;
    });
  }

  // kind: hit (damage), heal (heals the band), shield (blocks future damage).
  // Extras: ramp (each hit in a row adds this much power), stun (target skips
  // its next attack if every note is Great or better).
  var HEROES = {
    kettle: {
      name: 'Kettle', role: 'Drummer', maxHp: 120, color: '#e8843c', element: 'boom',
      blurb: 'Big hits on one enemy.',
      skills: {
        attack: { name: 'Thump', kind: 'hit', target: 'one', power: 10, cost: 0, pattern: P('0L 1L 2R 3L') },
        special: { name: 'Thunder Roll', kind: 'hit', target: 'one', power: 12, cost: 50, pattern: P('0L 0.5L 1R 1.5R 2L 2.5R 3L 3.5R') }
      }
    },
    reed: {
      name: 'Reed', role: 'Piper', maxHp: 95, color: '#4fb39a', element: 'breeze',
      blurb: 'Hits every enemy at once.',
      skills: {
        attack: { name: 'Gust Trill', kind: 'hit', target: 'all', power: 5, cost: 0, pattern: P('0R 0.5R 1L 2R 2.5R 3L') },
        special: { name: 'Echo Storm', kind: 'hit', target: 'all', power: 8, cost: 50, pattern: P('0L 0.5R 1L 1.5R 2L 2.5R 3L 3.5L') }
      }
    },
    chime: {
      name: 'Chime', role: 'Bell keeper', maxHp: 100, color: '#b57ee0', element: 'twang',
      blurb: 'Heals the whole band.',
      skills: {
        attack: { name: 'Ding', kind: 'hit', target: 'one', power: 7, cost: 0, pattern: P('0L 1R 2L 3R') },
        special: { name: 'Soothing Peal', kind: 'heal', target: 'all', power: 6, cost: 50, pattern: P('0L 1L 2R 2.5R 3L') }
      }
    },
    brio: {
      name: 'Brio', role: 'Fiddler', maxHp: 105, color: '#d9534f', element: 'twang',
      blurb: 'Long held notes; a crescendo that grows with every hit in a row.',
      skills: {
        attack: { name: 'Long Bow', kind: 'hit', target: 'one', power: 20, cost: 0, pattern: P('0L:1.5 2R:1.5') },
        special: { name: 'Crescendo', kind: 'hit', target: 'one', power: 7, cost: 50, ramp: 0.25, pattern: P('0L 0.5R 1L 1.5R 2L 2.5R 3L 3.5R') }
      }
    },
    tamba: {
      name: 'Tamba', role: 'Tambourinist', maxHp: 125, color: '#d4b23a', element: 'boom',
      blurb: 'Shakes up shields that soak the next enemy hits.',
      skills: {
        attack: { name: 'Jingle', kind: 'hit', target: 'one', power: 6, cost: 0, pattern: P('0L 0.5R 1L 2R 3R') },
        special: { name: 'Shake Shield', kind: 'shield', target: 'all', power: 7, cost: 40, pattern: P('0L 0.5L 1R 1.5R 2L 3R') }
      }
    },
    mira: {
      name: 'Mira', role: 'Horn player', maxHp: 110, color: '#5fa8d3', element: 'breeze',
      blurb: 'A clean blast stuns an enemy so it skips its attack.',
      skills: {
        attack: { name: 'Blare', kind: 'hit', target: 'one', power: 9, cost: 0, pattern: P('0L 1L 2R 3R') },
        special: { name: 'Stagger Blast', kind: 'hit', target: 'one', power: 9, cost: 40, stun: true, pattern: P('0R 1R 1.5L 2R:1') }
      }
    }
  };
  var ROSTER = ['kettle', 'reed', 'chime', 'brio', 'tamba', 'mira'];
  var DEFAULT_PARTY = ['kettle', 'reed', 'chime'];
  var PARTY_SIZE = 3;

  // Each enemy attacks with its own rhythm. `attack.tag` is the tell shown
  // before the notes arrive. Lanes may be mirrored at random.
  var ENEMIES = {
    moth: {
      name: 'Mumblemoth', maxHp: 90, damage: 10, color: '#7d8bb0', element: 'breeze', size: 0.8,
      attack: { name: 'Flutter', tag: 'FLUTTER: double tap', pattern: P('0L 0.5L') }
    },
    slug: {
      name: 'Static Slug', maxHp: 140, damage: 14, color: '#8fae5a', element: 'boom', size: 0.9,
      attack: { name: 'Crackle', tag: 'OFF-BEAT: between beats', pattern: P('0.5L 1.5R') }
    },
    wisp: {
      name: 'Tremble Wisp', maxHp: 75, damage: 8, color: '#8fd3e0', element: 'twang', size: 0.8,
      attack: { name: 'Shiver', tag: 'TRIPLET: three quick', pattern: P('0L 1/3L 2/3R') }
    },
    golem: {
      name: 'Mute Golem', maxHp: 280, damage: 36, color: '#8a8378', element: 'boom', size: 1.2,
      attack: { name: 'Slam', tag: 'SLAM: hold it!', pattern: P('0L:2') }
    },
    lull: {
      name: 'Lady Lull', maxHp: 650, damage: 19, color: '#5b4a8a', element: 'twang', size: 1.4, boss: true, shifts: true,
      attack: { name: 'Feint', tag: 'FEINT: skip the grey ones', pattern: P('0L 1Rx 1.5R 2Lx 2.5L 3R') }
    }
  };

  var WAVES = [
    { bpm: 100, enemies: ['moth', 'moth'] },
    { bpm: 106, enemies: ['moth', 'slug'] },
    { bpm: 112, enemies: ['wisp', 'slug', 'wisp'] },
    { bpm: 118, enemies: ['golem', 'wisp', 'moth'] },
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

  // Damage one attack note deals to one enemy. `mult` covers the element
  // edge (default 1).
  function noteDamage(power, grade, combo, mult) {
    return Math.round(power * HIT_MULT[grade] * comboBonus(combo || 0) * (mult === undefined ? 1 : mult));
  }

  // HP one heal note restores (or shield it adds) to one hero.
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
    return { id: id, name: d.name, hp: d.maxHp, maxHp: d.maxHp, acted: false, shield: 0 };
  }

  function makeEnemy(type, index) {
    var d = ENEMIES[type];
    return { uid: type + index, type: type, name: d.name, hp: d.maxHp, maxHp: d.maxHp, stunned: false, element: d.element };
  }

  function validParty(party) {
    if (!party || party.length !== PARTY_SIZE) return false;
    for (var i = 0; i < party.length; i++) {
      if (!HEROES[party[i]] || party.indexOf(party[i]) !== i) return false;
    }
    return true;
  }

  function newGame(seed, party) {
    var state = {
      wave: 0,
      heroes: (validParty(party) ? party : DEFAULT_PARTY).map(makeHero),
      enemies: [],
      groove: 0,
      combo: 0,
      bestCombo: 0,
      streak: 0, // hits in a row within the current phrase (for crescendo)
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

  // New player turn: everyone may act again; shields from last turn fade.
  function startPlayerTurn(state) {
    settleShifts(state);
    state.heroes.forEach(function (h) { h.acted = false; h.shield = 0; });
  }

  // Heroes who can still act this turn.
  function readyHeroes(state) {
    return state.heroes.filter(function (h) { return alive(h) && !h.acted; });
  }

  function canUse(state, heroId, skillKey) {
    var hero = findHero(state, heroId);
    if (!hero) return false;
    var skill = HEROES[heroId].skills[skillKey];
    return alive(hero) && !hero.acted && state.groove >= skill.cost;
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
    state.streak = 0;
    findHero(state, heroId).acted = true;
    return skill.pattern.map(function (p) {
      return {
        beat: p.beat, lane: p.lane, hold: p.hold, kind: skill.kind, actor: heroId,
        target: skill.target, targetUid: targetUid, power: skill.power,
        ramp: skill.ramp || 0, stun: !!skill.stun
      };
    });
  }

  // After every note of a hero action is judged: effects that depend on the
  // whole phrase. Returns events like applyNote.
  function finishHeroAction(state, notes) {
    var events = [];
    if (!notes.length || !notes[0].stun) return events;
    var clean = notes.every(function (n) { return n.grade === 'perfect' || n.grade === 'great'; });
    var e = findEnemy(state, notes[0].targetUid);
    if (!e || !alive(e)) e = livingEnemies(state)[0];
    if (clean && e) {
      if (e.stunImmune) {
        events.push({ type: 'resist', side: 'enemy', id: e.uid });
      } else {
        e.stunned = true;
        events.push({ type: 'stun', side: 'enemy', id: e.uid });
      }
    }
    return events;
  }

  // Enemy turn: each living enemy plays its own attack pattern against one
  // hero, one after another. Stunned enemies skip their turn and recover,
  // and can't be stunned again until they have attacked once.
  // The first note of each enemy carries `tag`, the tell shown on screen.
  function buildEnemyPhrase(state) {
    var notes = [];
    var cursor = 0;
    livingEnemies(state).forEach(function (e) {
      if (e.stunned) { e.stunned = false; e.stunImmune = true; return; }
      e.stunImmune = false;
      var d = ENEMIES[e.type];
      var heroes = livingHeroes(state);
      var target = heroes[Math.floor(state.rng() * heroes.length)];
      var mirror = state.rng() < 0.5;
      var end = 0;
      d.attack.pattern.forEach(function (p, i) {
        var lane = mirror ? (p.lane === 'L' ? 'R' : 'L') : p.lane;
        notes.push({
          beat: cursor + p.beat, lane: lane, hold: p.hold, decoy: !!p.decoy, kind: 'block',
          attacker: e.uid, heroId: target ? target.id : null, raw: d.damage,
          tag: i === 0 ? d.attack.tag : null
        });
        end = Math.max(end, p.beat + (p.hold || 0));
      });
      cursor += Math.ceil(end) + 1;
      // A shifting boss changes element after each attack (shown on screen).
      if (d.shifts) e.nextElement = nextElement(e.element);
    });
    return notes;
  }

  function nextElement(el) {
    return ELEMENT_ORDER[(ELEMENT_ORDER.indexOf(el) + 1) % ELEMENT_ORDER.length];
  }

  // Called when the enemy phrase is over: shifting enemies take their new
  // element. Returns the enemies that shifted.
  function settleShifts(state) {
    return state.enemies.filter(function (e) {
      if (!e.nextElement) return false;
      e.element = e.nextElement;
      delete e.nextElement;
      return alive(e);
    });
  }

  function stunnedSkippers(state) {
    return livingEnemies(state).filter(function (e) { return e.stunned; });
  }

  // Apply one judged note to the battle. Returns events for the UI:
  // {type:'damage'|'heal'|'shield'|'ko'|'block'|'dodge'|'stun', id, amount}
  function applyNote(state, note, grade) {
    var events = [];
    state.stats[grade] += 1;
    if (grade === 'miss') {
      state.combo = 0;
      state.streak = 0;
    } else {
      state.combo += 1;
      state.streak += 1;
      if (state.combo > state.bestCombo) state.bestCombo = state.combo;
    }
    var gain = GROOVE_GAIN[grade];
    if (note.kind === 'block') gain = grade === 'perfect' && !note.decoy ? 3 : 0;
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
      // Combo and streak counted before this note, so the first gets no bonus.
      var combo = grade === 'miss' ? 0 : state.combo - 1;
      var power = note.power * (1 + (note.ramp || 0) * (grade === 'miss' ? 0 : state.streak - 1));
      var heroEl = HEROES[note.actor] ? HEROES[note.actor].element : null;
      targets.forEach(function (e) {
        var enemyEl = e.element;
        var dmg = Math.min(e.hp, noteDamage(power, grade, combo, elementMult(heroEl, enemyEl)));
        e.hp -= dmg;
        events.push({ type: 'damage', side: 'enemy', id: e.uid, amount: dmg, grade: grade, edge: grade === 'miss' ? null : elementEdge(heroEl, enemyEl) });
        if (e.hp <= 0) events.push({ type: 'ko', side: 'enemy', id: e.uid });
      });
    } else if (note.kind === 'heal') {
      livingHeroes(state).forEach(function (h) {
        var amt = Math.min(h.maxHp - h.hp, healAmount(note.power, grade));
        h.hp += amt;
        events.push({ type: 'heal', side: 'hero', id: h.id, amount: amt, grade: grade });
      });
    } else if (note.kind === 'shield') {
      livingHeroes(state).forEach(function (h) {
        var amt = healAmount(note.power, grade);
        h.shield += amt;
        events.push({ type: 'shield', side: 'hero', id: h.id, amount: amt, grade: grade });
      });
    } else if (note.kind === 'block') {
      var attacker = findEnemy(state, note.attacker);
      if (!attacker || !alive(attacker)) return events;
      var hero = findHero(state, note.heroId);
      if (!hero || !alive(hero)) hero = livingHeroes(state)[0];
      if (!hero) return events;
      if (note.decoy && grade !== 'miss') {
        events.push({ type: 'dodge', side: 'hero', id: hero.id, amount: 0, grade: grade });
        return events;
      }
      var attEl = attacker.element, heroDefEl = HEROES[hero.id].element;
      // Pressing a decoy hurts as much as missing a real hit.
      var raw = blockedDamage(note.raw * elementMult(attEl, heroDefEl), note.decoy ? 'miss' : grade);
      var soaked = Math.min(hero.shield, raw);
      hero.shield -= soaked;
      var taken = Math.min(hero.hp, raw - soaked);
      hero.hp -= taken;
      events.push({ type: 'block', side: 'hero', id: hero.id, amount: taken, soaked: soaked, grade: grade,
        attacker: attacker.uid, fooled: !!note.decoy, edge: raw > 0 ? elementEdge(attEl, heroDefEl) : null });
      if (hero.hp <= 0) events.push({ type: 'ko', side: 'hero', id: hero.id });
    }
    return events;
  }

  return {
    HIT_MULT: HIT_MULT, BLOCK_TAKEN: BLOCK_TAKEN, GROOVE_GAIN: GROOVE_GAIN, GROOVE_MAX: GROOVE_MAX,
    HEROES: HEROES, ROSTER: ROSTER, DEFAULT_PARTY: DEFAULT_PARTY, PARTY_SIZE: PARTY_SIZE,
    ENEMIES: ENEMIES, WAVES: WAVES, parsePattern: P,
    ELEMENTS: ELEMENTS, ELEMENT_ORDER: ELEMENT_ORDER, ADVANTAGE: ADVANTAGE, DISADVANTAGE: DISADVANTAGE,
    elementMult: elementMult, elementEdge: elementEdge,
    makeRng: makeRng, comboBonus: comboBonus, noteDamage: noteDamage,
    healAmount: healAmount, blockedDamage: blockedDamage,
    validParty: validParty, newGame: newGame, startWave: startWave, nextWave: nextWave,
    startPlayerTurn: startPlayerTurn,
    livingHeroes: livingHeroes, livingEnemies: livingEnemies, readyHeroes: readyHeroes,
    waveCleared: waveCleared, partyDown: partyDown, isLastWave: isLastWave,
    canUse: canUse, findHero: findHero, findEnemy: findEnemy, stunnedSkippers: stunnedSkippers, settleShifts: settleShifts, nextElement: nextElement,
    beginHeroAction: beginHeroAction, finishHeroAction: finishHeroAction,
    buildEnemyPhrase: buildEnemyPhrase, applyNote: applyNote
  };
});
