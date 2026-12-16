/*
 * Combat rules: heroes, enemies, waves, beat patterns and damage math.
 * Pure state and functions, no DOM or audio. Works as a classic browser
 * script (window.Combat) and as a Node module (for tests).
 *
 * Grades come from Rhythm: 'perfect' | 'great' | 'good' | 'miss'.
 *
 * Each hero has four skills: basic, skill1, skill2 and ult. The band shares
 * one pool of Spark charges (max 6). Basic is free and Skill 1 costs 1;
 * both earn 1 Spark when at least 25% of their notes land and 2 at 75%.
 * Skill 2 costs 2 and the ult costs 4.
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
  // Size of a conductor's cue (next-attack bonus) for each grade, averaged.
  var BUFF_BY_GRADE = { perfect: 0.5, great: 0.4, good: 0.2, miss: 0 };
  var COMBO_STEP = 0.03; // +3% damage per note of combo ...
  var COMBO_CAP = 10;    // ... up to +30%
  var REVIVE_FRACTION = 0.3;      // between waves
  var SKILL_REVIVE_FRACTION = 0.2; // a revive skill stands a hero back up at this much
  var WAVE_HEAL_FRACTION = 0.3;

  // Spark charges, shared by the band.
  var SPARK_MAX = 6;
  var SPARK_START = 2;
  var SPARK_STEPS = [0.25, 0.75]; // share of notes landed for the 1st and 2nd Spark
  var SKILL_KEYS = ['basic', 'skill1', 'skill2', 'ult'];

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

  // Skill shorthand. kind: hit | heal | shield | buff | encore | taunt.
  // target: one (an enemy), all (every enemy, or the whole band for heal and
  // shield), ally (one bandmate you pick), self.
  // Extras: ramp (each hit in a row adds this much power), stun ('one' or
  // 'all', if every note is Great or better), revive (stands downed heroes
  // back up), reflect (shields hit back), gain (Sparks earned), weaken
  // (enemies hit this much softer next attack, if half the notes land), gale
  // (every enemy counts as weak to it), regen (heals again at the start of
  // this many turns), poison (each enemy hit loses about this much HP at
  // the start of each of its next 3 turns), overload (spends every Spark
  // left after the cost; each adds this much power), burst (each note of
  // the band's current combo adds this much power, up to 30 notes), guard
  // (a taunt: every enemy attack aims at this hero until the band's next
  // turn, and it takes this much less, if half the notes land).
  function S(name, kind, target, power, cost, pattern, extra) {
    var sk = { name: name, kind: kind, target: target, power: power, cost: cost, gain: cost <= 1 ? 2 : 0, pattern: P(pattern) };
    for (var k in extra || {}) sk[k] = extra[k];
    return sk;
  }

  var HEROES = {
    kettle: {
      name: 'Kettle', role: 'Drummer', maxHp: 120, color: '#e8843c', element: 'boom',
      blurb: 'Big hits on one enemy; the ult rattles every enemy so they hit softer.',
      skills: {
        basic: S('Thump', 'hit', 'one', 10, 0, '0L 1L 2R 3L'),
        skill1: S('Rumble', 'hit', 'all', 4, 1, '0L 0.5R 1L 1.5R 2L 3R'),
        skill2: S('Thunder Roll', 'hit', 'one', 12, 2, '0L 0.5L 1R 1.5R 2L 2.5R 3L 3.5R'),
        ult: S('Earthshaker', 'hit', 'all', 10, 4, '0L 0.5L 1R 1.5R 2L 2.5R 3L:1', { weaken: 0.4 })
      }
    },
    reed: {
      name: 'Reed', role: 'Piper', maxHp: 95, color: '#4fb39a', element: 'breeze',
      blurb: 'Hits every enemy at once; the ult is a gale every enemy is weak to.',
      skills: {
        basic: S('Gust Trill', 'hit', 'all', 5, 0, '0R 0.5R 1L 2R 2.5R 3L'),
        skill1: S('Piercing Whistle', 'hit', 'one', 13, 1, '0L 1R:1 2.5L'),
        skill2: S('Echo Storm', 'hit', 'all', 8, 2, '0L 0.5R 1L 1.5R 2L 2.5R 3L 3.5L'),
        ult: S('Hurricane Reel', 'hit', 'all', 9, 4, '0L 1/3L 2/3R 1R 1.5L 2R 2.5L 3R:1', { gale: true })
      }
    },
    chime: {
      name: 'Chime', role: 'Bell keeper', maxHp: 100, color: '#b57ee0', element: 'twang',
      blurb: 'Heals the whole band; the ult keeps healing for two more turns.',
      skills: {
        basic: S('Ding', 'hit', 'one', 7, 0, '0L 1R 2L 3R'),
        skill1: S('Little Peal', 'heal', 'all', 3, 1, '0L 1R 2L 3R'),
        skill2: S('Soothing Peal', 'heal', 'all', 6, 2, '0L 1L 2R 2.5R 3L'),
        ult: S('Sanctuary Bells', 'heal', 'all', 7, 4, '0L 0.5R 1L 1.5R 2L:1 3.5R', { regen: 2 })
      }
    },
    brio: {
      name: 'Brio', role: 'Fiddler', maxHp: 105, color: '#d9534f', element: 'twang',
      blurb: 'Long held notes; runs that grow with every hit in a row.',
      skills: {
        basic: S('Long Bow', 'hit', 'one', 20, 0, '0L:1.5 2R:1.5'),
        skill1: S('Pizzicato', 'hit', 'one', 7, 1, '0L 0.5R 1L 2R 2.5L 3R'),
        skill2: S('Crescendo', 'hit', 'one', 7, 2, '0L 0.5R 1L 1.5R 2L 2.5R 3L 3.5R', { ramp: 0.25 }),
        ult: S('Grand Cadenza', 'hit', 'one', 8, 4, '0L 0.5R 1L 1.5R 2L 2.5R 3L 3.5R 4L:1', { ramp: 0.35 })
      }
    },
    tamba: {
      name: 'Tamba', role: 'Tambourinist', maxHp: 125, color: '#d4b23a', element: 'boom',
      blurb: 'Shields that soak the next enemy hits; the ult makes them hit back.',
      skills: {
        basic: S('Jingle', 'hit', 'one', 7, 0, '0L 0.5R 1L 2R 3R'),
        skill1: S('Jangle Guard', 'shield', 'all', 3, 1, '0L 1R 2L 3R'),
        skill2: S('Shake Shield', 'shield', 'all', 7, 2, '0L 0.5L 1R 1.5R 2L 3R'),
        ult: S('Mirror Shake', 'shield', 'all', 8, 4, '0L 0.5R 1L 1.5R 2L 2.5R 3L 3.5R', { reflect: true })
      }
    },
    mira: {
      name: 'Mira', role: 'Horn player', maxHp: 110, color: '#5fa8d3', element: 'breeze',
      blurb: 'A clean blast stuns, so the enemy skips its attack.',
      skills: {
        basic: S('Blare', 'hit', 'one', 9, 0, '0L 1L 2R 3R'),
        skill1: S('Fanfare', 'hit', 'all', 4, 1, '0R 1L 1.5R 2L 3R'),
        skill2: S('Stagger Blast', 'hit', 'one', 9, 2, '0R 1R 1.5L 2R:1', { stun: 'one' }),
        ult: S('Sonic Boom', 'hit', 'all', 8, 4, '0L 0.5L 1R 1.5R 2L 2.5L 3R:1', { stun: 'all' })
      }
    },
    aria: {
      name: 'Aria', role: 'Singer', maxHp: 100, color: '#e87fb0', element: 'breeze',
      blurb: 'Heals the bandmate you pick; the ult can bring one back.',
      skills: {
        basic: S('Hum', 'hit', 'one', 7, 0, '0R 1L 2R 2.5L 3R'),
        skill1: S('Soft Verse', 'heal', 'ally', 7, 1, '0L 1R 2L 3R'),
        skill2: S('Mending Song', 'heal', 'ally', 12, 2, '0L:1 1.5R 2L:1 3R'),
        ult: S('Curtain Call', 'heal', 'ally', 14, 4, '0L 0.5R 1L 1.5R 2L 3R', { revive: true })
      }
    },
    baton: {
      name: 'Baton', role: 'Conductor', maxHp: 115, color: '#c7c7d6', element: 'twang',
      blurb: 'Cues a bandmate to hit harder; the ult lets the band play again.',
      skills: {
        basic: S('Baton Tap', 'hit', 'one', 8, 0, '0R 0.5L 1R 2R 3L'),
        skill1: S('Cue', 'buff', 'ally', 0, 1, '0L 1R 2L 3R'),
        skill2: S('Sharp Cutoff', 'hit', 'one', 11, 2, '0L 0.5R 1L 2R 2.5L 3R'),
        ult: S('Da Capo', 'encore', 'all', 0, 4, '0L 1L 2R 2.5R 3L 3.5R')
      }
    }
  };
  // Creatures of the Hush can join the band too.
  HEROES.moth = {
    name: 'Mumblemoth', role: 'Duster', maxHp: 105, color: '#7d8bb0', element: 'breeze', creature: true,
    blurb: 'Sleepy dust that keeps hurting for 3 turns; the ult dusts every enemy.',
    skills: {
      basic: S('Flutter', 'hit', 'one', 8, 0, '0L 0.5L 1R 1.5R 2L 3R'),
      skill1: S('Itchy Dust', 'hit', 'one', 5, 1, '0L 1R 2L 3R', { poison: 7 }),
      skill2: S('Dust Cloud', 'hit', 'all', 3, 2, '0L 0.5L 1R 1.5R 2L 3R', { poison: 4 }),
      ult: S('Lullaby Swarm', 'hit', 'all', 6, 4, '0L 0.5L 1R 1.5R 2L 2.5L 3R 3.5R', { poison: 12 })
    }
  };
  HEROES.slug = {
    name: 'Static Slug', role: 'Charger', maxHp: 120, color: '#8fae5a', element: 'boom', creature: true,
    blurb: 'Builds Sparks fast; the ult pours every Spark left into one shock.',
    skills: {
      basic: S('Crackle', 'hit', 'one', 9, 0, '0.5L 1.5R 2.5L 3.5R'),
      skill1: S('Static Build', 'hit', 'one', 4, 1, '0L 0.5R 1L 1.5R 2L 2.5R', { gain: 3 }),
      skill2: S('Jolt', 'hit', 'all', 5, 2, '0.5L 1R 1.5L 2R 2.5L 3R'),
      ult: S('Overload', 'hit', 'one', 9, 4, '0.5L 1R 1.5L 2R 2.5L 3R 3.5L', { overload: 0.5 })
    }
  };
  HEROES.wisp = {
    name: 'Tremble Wisp', role: 'Flurry', maxHp: 100, color: '#8fd3e0', element: 'twang', creature: true,
    blurb: 'Fast triplets that build combo; the ult cashes the combo in.',
    skills: {
      basic: S('Shiver', 'hit', 'one', 5, 0, '0L 1/3L 2/3R 1R 4/3R 5/3L 2L 7/3L 8/3R'),
      skill1: S('Cold Flicker', 'hit', 'all', 3, 1, '0L 1/3R 2/3L 1R 4/3L 5/3R'),
      skill2: S('Rattle Run', 'hit', 'one', 6, 2, '0L 1/3L 2/3L 1R 4/3R 5/3R 2L 7/3R 8/3L 3R'),
      ult: S('Shatter', 'hit', 'one', 12, 4, '0L 1R 2L 3R:1', { burst: 0.05 })
    }
  };
  HEROES.golem = {
    name: 'Mute Golem', role: 'Wall', maxHp: 150, color: '#8a8378', element: 'boom', creature: true,
    blurb: 'Slow, heavy blows; the ult draws every enemy attack to itself.',
    skills: {
      basic: S('Slam', 'hit', 'one', 20, 0, '0L:2 3R'),
      skill1: S('Pebble Toss', 'hit', 'one', 8, 1, '0L 1R 2L 3R'),
      skill2: S('Quake Step', 'hit', 'all', 7, 2, '0L:1 1.5R 2L:1 3.5R'),
      ult: S('Stone Wall', 'taunt', 'self', 0, 4, '0L:1 1.5R 2L:1 3.5R 4L', { guard: 0.5 })
    }
  };
  var ROSTER = ['kettle', 'reed', 'chime', 'brio', 'tamba', 'mira', 'aria', 'baton', 'moth', 'slug', 'wisp', 'golem'];
  var DEFAULT_PARTY = ['kettle', 'reed', 'chime'];
  var PARTY_SIZE = 3;
  var ENCORE_NEEDS = 0.5; // Da Capo works if at least half its notes land
  var POISON_TURNS = 3;
  var BURST_CAP = 30; // combo notes a burst can cash in

  // Each enemy attacks with its own rhythm. `attack.tag` is the tell shown
  // before the notes arrive. Lanes may be mirrored at random.
  var ENEMIES = {
    moth: {
      name: 'Mumblemoth', maxHp: 115, damage: 13, color: '#7d8bb0', element: 'breeze', size: 0.8,
      attack: { name: 'Flutter', tag: 'FLUTTER: double tap', pattern: P('0L 0.5L') }
    },
    slug: {
      name: 'Static Slug', maxHp: 180, damage: 18, color: '#8fae5a', element: 'boom', size: 0.9,
      attack: { name: 'Crackle', tag: 'OFF-BEAT: between beats', pattern: P('0.5L 1.5R') }
    },
    wisp: {
      name: 'Tremble Wisp', maxHp: 100, damage: 10, color: '#8fd3e0', element: 'twang', size: 0.8,
      attack: { name: 'Shiver', tag: 'TRIPLET: three quick', pattern: P('0L 1/3L 2/3R') }
    },
    golem: {
      name: 'Mute Golem', maxHp: 360, damage: 46, color: '#8a8378', element: 'boom', size: 1.2,
      attack: { name: 'Slam', tag: 'SLAM: hold it!', pattern: P('0L:2') }
    },
    lull: {
      name: 'Lady Lull', maxHp: 1300, damage: 20, color: '#5b4a8a', element: 'twang', size: 1.4, boss: true, shifts: true,
      attack: { name: 'Feint', tag: 'FEINT: skip the grey ones', pattern: P('0L 1Rx 1.5R 2Lx 2.5L 3R') },
      // Second phase from half HP: the music speeds up and she adds Grand
      // Hush, a long hold in one lane while hits (and a fake) come in the other.
      // From then on she alternates it with Feint, Grand Hush first.
      phase2: {
        at: 0.5, tempoUp: 12,
        attack: { name: 'Grand Hush', tag: 'GRAND HUSH: hold on, tap the other lane', pattern: P('0L:3 0.5R 1R 1.5Rx 2.5R') }
      }
    }
  };
  var PHASE_TWO = 2;

  var WAVES = [
    { bpm: 100, enemies: ['moth', 'moth'] },
    { bpm: 106, enemies: ['moth', 'slug'] },
    { bpm: 112, enemies: ['wisp', 'slug', 'wisp'] },
    { bpm: 118, enemies: ['golem', 'wisp', 'moth'] },
    { bpm: 124, enemies: ['lull'] }
  ];

  // Custom battle: pick 1 to 3 foes of any kind, with at most one boss.
  var ENEMY_ORDER = ['moth', 'slug', 'wisp', 'golem', 'lull'];
  var MAX_FOES = 3;

  function validFoes(foes) {
    if (!foes || foes.length < 1 || foes.length > MAX_FOES) return false;
    var bosses = 0;
    for (var i = 0; i < foes.length; i++) {
      if (!ENEMIES[foes[i]]) return false;
      if (ENEMIES[foes[i]].boss) bosses++;
    }
    return bosses <= 1;
  }

  // First campaign wave a foe shows up in (its tempo and song suit it).
  function homeWave(type) {
    for (var i = 0; i < WAVES.length; i++) if (WAVES[i].enemies.indexOf(type) >= 0) return i;
    return 0;
  }

  // One-fight wave for a custom lineup, at the tempo of its toughest foe.
  function customWave(foes) {
    var idx = Math.max.apply(null, foes.map(homeWave));
    return { bpm: WAVES[idx].bpm, song: idx, enemies: foes.slice() };
  }

  // A random valid lineup of 1 to 3 foes.
  function randomFoes(rng) {
    var n = 1 + Math.floor(rng() * MAX_FOES);
    var out = [];
    while (out.length < n) {
      var f = ENEMY_ORDER[Math.floor(rng() * ENEMY_ORDER.length)];
      if (validFoes(out.concat([f]))) out.push(f);
    }
    return out;
  }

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
  // edge and buffs (default 1).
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

  function landedShare(grades) {
    if (!grades.length) return 0;
    return grades.filter(function (g) { return g !== 'miss'; }).length / grades.length;
  }

  // Sparks earned by a skill that can earn up to `gain`. A skill that earns
  // 3 gets one each at 25%, 50% and 75%.
  function sparksEarned(gain, grades) {
    var share = landedShare(grades);
    var n = 0;
    (gain > SPARK_STEPS.length ? [0.25, 0.5, 0.75] : SPARK_STEPS).forEach(function (step) { if (share >= step - 1e-9) n++; });
    return Math.min(gain, n);
  }

  // Next-attack bonus from a cue: average of BUFF_BY_GRADE, to the nearest 5%.
  function buffSize(grades) {
    if (!grades.length) return 0;
    var sum = grades.reduce(function (a, g) { return a + BUFF_BY_GRADE[g]; }, 0);
    return Math.round((sum / grades.length) * 20) / 20;
  }

  // ---- State ----------------------------------------------------------------

  function makeHero(id) {
    var d = HEROES[id];
    return { id: id, name: d.name, hp: d.maxHp, maxHp: d.maxHp, acted: false, shield: 0, reflect: false, buff: 0, regen: null, taunt: 0 };
  }

  function makeEnemy(type, index) {
    var d = ENEMIES[type];
    return { uid: type + index, type: type, name: d.name, hp: d.maxHp, maxHp: d.maxHp, stunned: false, element: d.element, weak: 0, poison: null };
  }

  function validParty(party) {
    if (!party || party.length !== PARTY_SIZE) return false;
    for (var i = 0; i < party.length; i++) {
      if (!HEROES[party[i]] || party.indexOf(party[i]) !== i) return false;
    }
    return true;
  }

  // With `foes` (a valid custom lineup) the game is one fight against them;
  // without, it is the five-wave campaign.
  function newGame(seed, party, foes) {
    var custom = validFoes(foes);
    var state = {
      wave: 0,
      custom: custom,
      waves: custom ? [customWave(foes)] : WAVES,
      heroes: (validParty(party) ? party : DEFAULT_PARTY).map(makeHero),
      enemies: [],
      sparks: SPARK_START,
      combo: 0,
      bestCombo: 0,
      streak: 0, // hits in a row within the current phrase (for ramp skills)
      stats: { perfect: 0, great: 0, good: 0, miss: 0 },
      rng: makeRng(seed === undefined ? Date.now() : seed)
    };
    startWave(state, 0);
    return state;
  }

  function startWave(state, index) {
    state.wave = index;
    state.enemies = state.waves[index].enemies.map(makeEnemy);
    startPlayerTurn(state);
  }

  function alive(c) { return c.hp > 0; }
  function livingHeroes(state) { return state.heroes.filter(alive); }
  function livingEnemies(state) { return state.enemies.filter(alive); }
  function waveCleared(state) { return livingEnemies(state).length === 0; }
  function partyDown(state) { return livingHeroes(state).length === 0; }
  function isLastWave(state) { return state.wave === state.waves.length - 1; }

  // The wave being fought, with its tempo and song. A living boss in its
  // second phase speeds the music up.
  function currentWave(state) {
    var w = state.waves[state.wave];
    var up = 0;
    livingEnemies(state).forEach(function (e) {
      var p2 = ENEMIES[e.type].phase2;
      if (p2 && e.phase === PHASE_TWO) up = Math.max(up, p2.tempoUp);
    });
    return { bpm: w.bpm + up, song: w.song === undefined ? state.wave : w.song, enemies: w.enemies };
  }

  // New player turn: everyone may act again; shields from last turn fade and
  // healing songs tick. Returns events for the UI (heals from regen).
  function startPlayerTurn(state) {
    var events = [];
    settleShifts(state);
    state.heroes.forEach(function (h) {
      h.acted = false; h.shield = 0; h.reflect = false; h.taunt = 0;
      if (!h.regen) return;
      if (alive(h)) {
        var amt = Math.min(h.maxHp - h.hp, h.regen.amount);
        h.hp += amt;
        events.push({ type: 'heal', side: 'hero', id: h.id, amount: amt, regen: true });
      }
      h.regen.turns -= 1;
      if (h.regen.turns <= 0) h.regen = null;
    });
    return events;
  }

  // Heroes who can still act this turn.
  function readyHeroes(state) {
    return state.heroes.filter(function (h) { return alive(h) && !h.acted; });
  }

  function skillOf(heroId, key) {
    var d = HEROES[heroId];
    return d ? d.skills[key] || null : null;
  }

  function canUse(state, heroId, skillKey) {
    var hero = findHero(state, heroId);
    var skill = skillOf(heroId, skillKey);
    if (!hero || !skill) return false;
    return alive(hero) && !hero.acted && state.sparks >= skill.cost;
  }

  // Bandmates a skill may pick: living ones, plus downed ones for a revive.
  function allyChoices(state, heroId, skillKey) {
    var skill = skillOf(heroId, skillKey);
    if (!skill || skill.target !== 'ally') return [];
    return state.heroes.filter(function (h) { return alive(h) || skill.revive; });
  }

  // Default pick for an ally skill: the most hurt bandmate for heals
  // (a downed one first for a revive), a ready hitter for cues.
  function suggestAlly(state, heroId, skillKey) {
    var skill = skillOf(heroId, skillKey);
    var choices = allyChoices(state, heroId, skillKey);
    if (!choices.length) return null;
    if (skill.kind === 'heal') {
      return choices.slice().sort(function (a, b) { return a.hp / a.maxHp - b.hp / b.maxHp; })[0].id;
    }
    var others = choices.filter(function (h) { return h.id !== heroId; });
    var ready = others.filter(function (h) { return !h.acted; });
    return (ready[0] || others[0] || choices[0]).id;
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

  // Start a hero action: spend Sparks, mark acted, return the beat pattern.
  // targetUid is the enemy for 'one' skills, allyId the bandmate for 'ally'.
  function beginHeroAction(state, heroId, skillKey, targetUid, allyId) {
    if (!canUse(state, heroId, skillKey)) return null;
    var skill = skillOf(heroId, skillKey);
    if (skill.target === 'ally') {
      var ok = allyChoices(state, heroId, skillKey).some(function (h) { return h.id === allyId; });
      if (!ok) allyId = suggestAlly(state, heroId, skillKey);
      if (!allyId) return null;
    }
    state.sparks -= skill.cost;
    var power = skill.power, overloaded = 0;
    if (skill.overload) {
      overloaded = state.sparks;
      state.sparks = 0;
      power = Math.round(power * (1 + skill.overload * overloaded));
    }
    if (skill.burst) power = Math.round(power * (1 + skill.burst * Math.min(state.combo, BURST_CAP)));
    state.streak = 0;
    findHero(state, heroId).acted = true;
    return skill.pattern.map(function (p) {
      return {
        beat: p.beat, lane: p.lane, hold: p.hold, kind: skill.kind, actor: heroId, skill: skillKey,
        target: skill.target, targetUid: targetUid, allyId: skill.target === 'ally' ? allyId : null,
        power: power, overloaded: overloaded, ramp: skill.ramp || 0, stun: skill.stun || null,
        revive: !!skill.revive, reflect: !!skill.reflect, gale: !!skill.gale, poison: skill.poison || 0
      };
    });
  }

  function stunEnemy(e, events) {
    if (e.stunImmune) events.push({ type: 'resist', side: 'enemy', id: e.uid });
    else { e.stunned = true; events.push({ type: 'stun', side: 'enemy', id: e.uid }); }
  }

  // After every note of a hero action is judged: Sparks earned, cues, stuns,
  // encores, and a used-up cue. Returns events like applyNote.
  function finishHeroAction(state, notes) {
    var events = [];
    if (!notes.length) return events;
    var first = notes[0];
    var skill = skillOf(first.actor, first.skill);
    var actor = findHero(state, first.actor);
    var grades = notes.map(function (n) { return n.grade || 'miss'; });

    if (skill && skill.gain) {
      var earned = Math.min(sparksEarned(skill.gain, grades), SPARK_MAX - state.sparks);
      state.sparks += earned;
      events.push({ type: 'sparks', side: 'hero', id: first.actor, amount: earned });
    }

    if (first.overloaded) events.push({ type: 'overload', side: 'hero', id: first.actor, amount: first.overloaded });

    if (first.kind === 'hit' && actor) actor.buff = 0; // the cue is used up

    if (first.kind === 'buff') {
      var ally = findHero(state, first.allyId);
      var size = buffSize(grades);
      if (ally && alive(ally) && size > 0) {
        ally.buff = Math.max(ally.buff, size);
        events.push({ type: 'buff', side: 'hero', id: ally.id, amount: Math.round(ally.buff * 100) });
      }
    }

    if (first.kind === 'encore') {
      if (landedShare(grades) >= ENCORE_NEEDS - 1e-9) {
        var again = state.heroes.filter(function (h) { return alive(h) && h.id !== first.actor && h.acted; });
        again.forEach(function (h) {
          h.acted = false;
          events.push({ type: 'encore', side: 'hero', id: h.id });
        });
      } else {
        events.push({ type: 'fizzle', side: 'hero', id: first.actor });
      }
    }

    if (first.kind === 'taunt' && actor) {
      if (landedShare(grades) >= 0.5 - 1e-9) {
        actor.taunt = skill.guard;
        events.push({ type: 'taunt', side: 'hero', id: actor.id, amount: Math.round(skill.guard * 100) });
      } else {
        events.push({ type: 'fizzle', side: 'hero', id: actor.id, skill: skill.name });
      }
    }

    if (skill && skill.weaken) {
      if (landedShare(grades) >= 0.5 - 1e-9) {
        livingEnemies(state).forEach(function (e) {
          e.weak = Math.max(e.weak || 0, skill.weaken);
          events.push({ type: 'weaken', side: 'enemy', id: e.uid, amount: Math.round(skill.weaken * 100) });
        });
      }
    }

    if (skill && skill.poison) {
      var mult = grades.reduce(function (a, g) { return a + HIT_MULT[g]; }, 0) / grades.length;
      var dose = Math.round(skill.poison * mult);
      if (dose > 0) {
        var hit;
        if (first.target === 'all') hit = livingEnemies(state);
        else {
          var one = findEnemy(state, first.targetUid);
          if (!one || !alive(one)) one = livingEnemies(state)[0];
          hit = one ? [one] : [];
        }
        hit.forEach(function (e) {
          var cur = e.poison ? e.poison.amount : 0;
          e.poison = { amount: Math.max(cur, dose), turns: POISON_TURNS };
          events.push({ type: 'poison', side: 'enemy', id: e.uid, amount: e.poison.amount, turns: POISON_TURNS });
        });
      }
    }

    if (skill && skill.regen) {
      var per = grades.reduce(function (a, g) { return a + HIT_MULT[g]; }, 0) / grades.length;
      var amount = Math.round(skill.power * per);
      if (amount > 0) {
        livingHeroes(state).forEach(function (h) {
          h.regen = { amount: amount, turns: skill.regen };
          events.push({ type: 'regen', side: 'hero', id: h.id, amount: amount, turns: skill.regen });
        });
      }
    }

    if (first.stun) {
      var clean = grades.every(function (g) { return g === 'perfect' || g === 'great'; });
      if (clean) {
        if (first.stun === 'all') livingEnemies(state).forEach(function (e) { stunEnemy(e, events); });
        else {
          var e = findEnemy(state, first.targetUid);
          if (!e || !alive(e)) e = livingEnemies(state)[0];
          if (e) stunEnemy(e, events);
        }
      }
    }
    return events;
  }

  // Start of the enemy turn, before the attacks: poison ticks. Returns
  // events (damage, and a KO if the poison finishes one off).
  function beginEnemyTurn(state) {
    var events = [];
    livingEnemies(state).forEach(function (e) {
      if (!e.poison) return;
      damageEnemy(e, e.poison.amount, 'poison', null, events);
      e.poison.turns -= 1;
      if (e.poison.turns <= 0 || !alive(e)) e.poison = null;
    });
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
      var attack = attackOf(e);
      var raw = Math.round(d.damage * (1 - (e.weak || 0)));
      e.weak = 0; // the rattle wears off once it has attacked
      var heroes = livingHeroes(state);
      var target = heroes[Math.floor(state.rng() * heroes.length)];
      var wall = heroes.filter(function (h) { return h.taunt > 0; })[0];
      if (wall) target = wall;
      var mirror = state.rng() < 0.5;
      var end = 0;
      attack.pattern.forEach(function (p, i) {
        var lane = mirror ? (p.lane === 'L' ? 'R' : 'L') : p.lane;
        notes.push({
          beat: cursor + p.beat, lane: lane, hold: p.hold, decoy: !!p.decoy, kind: 'block',
          attacker: e.uid, heroId: target ? target.id : null, raw: raw,
          tag: i === 0 ? attack.tag : null
        });
        end = Math.max(end, p.beat + (p.hold || 0));
      });
      cursor += Math.ceil(end) + 1;
      // A shifting boss changes element after each attack (shown on screen).
      if (d.shifts) e.nextElement = nextElement(e.element);
    });
    return notes;
  }

  // The attack this enemy plays next. A boss in its second phase alternates
  // its signature attack with its usual one, signature first.
  function attackOf(e) {
    var d = ENEMIES[e.type];
    if (e.phase !== PHASE_TWO || !d.phase2) return d.attack;
    var sig = (e.phaseTurns || 0) % 2 === 0;
    e.phaseTurns = (e.phaseTurns || 0) + 1;
    return sig ? d.phase2.attack : d.attack;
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

  function knockOut(hero, events) {
    hero.buff = 0;
    hero.taunt = 0;
    hero.regen = null;
    hero.shield = 0;
    hero.reflect = false;
    events.push({ type: 'ko', side: 'hero', id: hero.id });
  }

  function damageEnemy(e, amount, grade, edge, events) {
    var dmg = Math.min(e.hp, amount);
    e.hp -= dmg;
    events.push({ type: 'damage', side: 'enemy', id: e.uid, amount: dmg, grade: grade, edge: edge });
    if (e.hp <= 0) events.push({ type: 'ko', side: 'enemy', id: e.uid });
    else checkPhase(e, events);
  }

  // A boss with a second phase enters it once its HP falls to the mark.
  function checkPhase(e, events) {
    var p2 = ENEMIES[e.type].phase2;
    if (!p2 || e.phase === PHASE_TWO || e.hp > e.maxHp * p2.at) return;
    e.phase = PHASE_TWO;
    e.phaseTurns = 0;
    events.push({ type: 'phase', side: 'enemy', id: e.uid, phase: PHASE_TWO });
  }

  // Apply one judged note to the battle. Returns events for the UI:
  // {type:'damage'|'heal'|'revive'|'shield'|'ko'|'block'|'dodge', side, id, amount, edge}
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
      var actor = findHero(state, note.actor);
      var buff = actor ? actor.buff : 0;
      var heroEl = HEROES[note.actor] ? HEROES[note.actor].element : null;
      targets.forEach(function (e) {
        var enemyEl = e.element;
        var edgeMult = note.gale ? ADVANTAGE : elementMult(heroEl, enemyEl);
        var edge = note.gale ? 'strong' : elementEdge(heroEl, enemyEl);
        damageEnemy(e, noteDamage(power, grade, combo, edgeMult * (1 + buff)), grade,
          grade === 'miss' ? null : edge, events);
      });
    } else if (note.kind === 'heal') {
      var who = note.target === 'ally' ? [findHero(state, note.allyId)].filter(Boolean) : state.heroes;
      who.forEach(function (h) {
        if (!alive(h)) {
          if (!note.revive || grade === 'miss') return;
          h.hp = Math.round(h.maxHp * SKILL_REVIVE_FRACTION);
          events.push({ type: 'revive', side: 'hero', id: h.id, amount: h.hp, grade: grade });
          return;
        }
        var amt = Math.min(h.maxHp - h.hp, healAmount(note.power, grade));
        h.hp += amt;
        events.push({ type: 'heal', side: 'hero', id: h.id, amount: amt, grade: grade });
      });
    } else if (note.kind === 'shield') {
      livingHeroes(state).forEach(function (h) {
        var amt = healAmount(note.power, grade);
        h.shield += amt;
        if (note.reflect && grade !== 'miss') h.reflect = true;
        events.push({ type: 'shield', side: 'hero', id: h.id, amount: amt, grade: grade, reflect: h.reflect });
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
      var raw = blockedDamage(note.raw * elementMult(attEl, heroDefEl) * (1 - (hero.taunt || 0)), note.decoy ? 'miss' : grade);
      var soaked = Math.min(hero.shield, raw);
      hero.shield -= soaked;
      var taken = Math.min(hero.hp, raw - soaked);
      hero.hp -= taken;
      events.push({
        type: 'block', side: 'hero', id: hero.id, amount: taken, soaked: soaked, grade: grade,
        attacker: attacker.uid, fooled: !!note.decoy, edge: raw > 0 ? elementEdge(attEl, heroDefEl) : null
      });
      if (soaked > 0 && hero.reflect) damageEnemy(attacker, soaked, grade, null, events);
      if (hero.hp <= 0) knockOut(hero, events);
    }
    return events;
  }

  return {
    HIT_MULT: HIT_MULT, BLOCK_TAKEN: BLOCK_TAKEN, BUFF_BY_GRADE: BUFF_BY_GRADE,
    SPARK_MAX: SPARK_MAX, SPARK_START: SPARK_START, SPARK_STEPS: SPARK_STEPS, SKILL_KEYS: SKILL_KEYS,
    HEROES: HEROES, ROSTER: ROSTER, DEFAULT_PARTY: DEFAULT_PARTY, PARTY_SIZE: PARTY_SIZE,
    ENEMIES: ENEMIES, WAVES: WAVES, parsePattern: P,
    ENEMY_ORDER: ENEMY_ORDER, MAX_FOES: MAX_FOES, validFoes: validFoes, randomFoes: randomFoes,
    customWave: customWave, currentWave: currentWave, PHASE_TWO: PHASE_TWO,
    ELEMENTS: ELEMENTS, ELEMENT_ORDER: ELEMENT_ORDER, ADVANTAGE: ADVANTAGE, DISADVANTAGE: DISADVANTAGE,
    elementMult: elementMult, elementEdge: elementEdge,
    makeRng: makeRng, comboBonus: comboBonus, noteDamage: noteDamage,
    healAmount: healAmount, blockedDamage: blockedDamage,
    landedShare: landedShare, sparksEarned: sparksEarned, buffSize: buffSize,
    validParty: validParty, newGame: newGame, startWave: startWave, nextWave: nextWave,
    startPlayerTurn: startPlayerTurn,
    livingHeroes: livingHeroes, livingEnemies: livingEnemies, readyHeroes: readyHeroes,
    waveCleared: waveCleared, partyDown: partyDown, isLastWave: isLastWave,
    skillOf: skillOf, canUse: canUse, allyChoices: allyChoices, suggestAlly: suggestAlly,
    findHero: findHero, findEnemy: findEnemy, stunnedSkippers: stunnedSkippers, settleShifts: settleShifts, nextElement: nextElement,
    beginHeroAction: beginHeroAction, finishHeroAction: finishHeroAction,
    buildEnemyPhrase: buildEnemyPhrase, beginEnemyTurn: beginEnemyTurn, applyNote: applyNote
  };
});
