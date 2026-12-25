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
  //   "2/3L"  beats can be fractions
  // Every song has a kick on beats 0 and 2 of a bar, a snare on 1 and 3 and
  // hats on the half beats, so charts keep to those: F more often with the
  // kick, J with the snare. A quarter beat (".75") only as a quick step into the next
  // beat, never in a Basic. More notes in a move means less power for each.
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
  // (every enemy counts as weak to it), regen (heals again, regenPower per
  // hero, at the start of this many turns), poison (each enemy hit loses about this much HP at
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
      name: 'Kettle', tag: 'Big hits', role: 'Drummer', maxHp: 120, color: '#e8843c', element: 'boom',
      skills: {
        basic: S('Thump', 'hit', 'one', 5, 0, '0L 0.5L 1R 1.5L 2L 2.5L 3R 3.5R'),
        skill1: S('Rumble', 'hit', 'all', 2.6, 1, '0L 0.5L 1R 1.5R 2L 2.75L 3R 4L 5R'),
        skill2: S('Thunder Roll', 'hit', 'one', 8.7, 2, '0L 0.5L 1R 1.75R 2L 2.5L 3R 4L 4.5L 5R 6L'),
        ult: S('Earthshaker', 'hit', 'all', 6.4, 4, '0L 0.5L 1R 1.5R 2L 2.75R 3L 4L 4.5L 5R 6L:2', { weaken: 0.4 })
      }
    },
    reed: {
      name: 'Reed', tag: 'Hits everyone', role: 'Piper', maxHp: 95, color: '#4fb39a', element: 'breeze',
      skills: {
        basic: S('Gust Trill', 'hit', 'all', 3.7, 0, '0R 0.5L 1L 1.5R 2R 2.5L 3L 4R'),
        skill1: S('Piercing Whistle', 'hit', 'one', 4.2, 1, '0L 0.5L 1R 1.5R:1 2L 3L 3.75L 4R 5L'),
        skill2: S('Echo Storm', 'hit', 'all', 6.4, 2, '0L 0.5R 1L 1.5R 2L 2.75R 3L 4R 5L 6R'),
        ult: S('Hurricane Reel', 'hit', 'all', 6.5, 4, '0L 0.5L 1R 1.5R 2L 2.5L 3R 3.75L 4R 5L 6R:2', { gale: true })
      }
    },
    chime: {
      name: 'Chime', tag: 'Heals the band', role: 'Bell keeper', maxHp: 100, color: '#b57ee0', element: 'twang',
      skills: {
        basic: S('Ding', 'hit', 'one', 3.4, 0, '0L 1R 1.5L 2L 2.5R 3R 3.5L 4L'),
        skill1: S('Little Peal', 'heal', 'all', 1.3, 1, '0L 0.5R 1R 1.5L 2L 2.75L 3R 4L 5R'),
        skill2: S('Soothing Peal', 'heal', 'all', 3, 2, '0L 0.5R 1R 1.5L 2R 2.75L 3R 4L 4.75L 5R'),
        ult: S('Sanctuary Bells', 'heal', 'all', 4.2, 4, '0L 0.5R 1L 2L:1 2.5R 3.5R 4L 4.75R 5L 6R', { regen: 2, regenPower: 7 })
      }
    },
    brio: {
      name: 'Brio', tag: 'Building combos', role: 'Fiddler', maxHp: 105, color: '#d9534f', element: 'twang',
      skills: {
        basic: S('Long Bow', 'hit', 'one', 5.6, 0, '0L:1 0.5R 1.5R 2R:1 2.5L 3.5L 4R'),
        skill1: S('Pizzicato', 'hit', 'one', 4.7, 1, '0L 0.5R 1L 1.5R 2L 2.5R 3L 3.75L 4R'),
        skill2: S('Crescendo', 'hit', 'one', 4.7, 2, '0L 0.5R 1L 1.5R 2L 2.5R 3L 3.75R 4L 4.5R 5L 6R', { ramp: 0.16 }),
        ult: S('Grand Cadenza', 'hit', 'one', 5.1, 4, '0L 0.5R 1L 1.75R 2L 2.5R 3L 3.75R 4L 4.5R 5L 5.5R 6L 7R:1', { ramp: 0.22 })
      }
    },
    tamba: {
      name: 'Tamba', tag: 'Shields the band', role: 'Tambourinist', maxHp: 125, color: '#d4b23a', element: 'boom',
      skills: {
        basic: S('Jingle', 'hit', 'one', 4.3, 0, '0L 0.5R 1L 1.5R 2L 3R 3.5R 4L'),
        skill1: S('Jangle Guard', 'shield', 'all', 1.3, 1, '0L 0.5R 1R 2L 3R 3.5L 3.75R 4L 5R'),
        skill2: S('Shake Shield', 'shield', 'all', 4.2, 2, '0L 0.5L 1R 1.5R 2L 2.75R 3L 4R 5L 6R'),
        ult: S('Mirror Shake', 'shield', 'all', 5.3, 4, '0L 0.5R 1L 1.5R 2L 2.75R 3L 3.5R 4L 4.75R 5L 6R', { reflect: true })
      }
    },
    mira: {
      name: 'Mira', tag: 'Stuns foes', role: 'Horn player', maxHp: 110, color: '#5fa8d3', element: 'breeze',
      skills: {
        basic: S('Blare', 'hit', 'one', 4.5, 0, '0L 0.5L 1R 2L 2.5L 3R 3.5R 4L'),
        skill1: S('Fanfare', 'hit', 'all', 2.3, 1, '0L 0.5R 1L 1.5R 2L 2.75L 3R 3.5R 4L'),
        skill2: S('Stagger Blast', 'hit', 'one', 4, 2, '0L 0.5R 1R 2L 2.5R 2.75L 3R 4L 5R:1', { stun: 'one' }),
        ult: S('Sonic Boom', 'hit', 'all', 5.6, 4, '0L 0.5L 1R 1.5R 2L 2.75R 3L 4R 5L 6R:2', { stun: 'all' })
      }
    },
    aria: {
      name: 'Aria', tag: 'Heals and revives', role: 'Singer', maxHp: 100, color: '#e87fb0', element: 'breeze',
      skills: {
        basic: S('Hum', 'hit', 'one', 4.3, 0, '0R 1L 1.5L 2R 2.5L 3R 3.5L 4R'),
        skill1: S('Soft Verse', 'heal', 'ally', 3.2, 1, '0L 1R 1.5L 2L 2.5R 3R 3.75R 4L 5R'),
        skill2: S('Mending Song', 'heal', 'ally', 5.4, 2, '0L:1 0.5R 1.5R 2L:1 2.5R 3.75R 4L 5R 6L'),
        ult: S('Curtain Call', 'heal', 'ally', 7.6, 4, '0L 0.5R 1L 1.5R 2L 3R 3.5L 3.75R 4L 5R 6L', { revive: true })
      }
    },
    baton: {
      name: 'Baton', tag: 'Powers up allies', role: 'Conductor', maxHp: 115, color: '#c7c7d6', element: 'twang',
      skills: {
        basic: S('Baton Tap', 'hit', 'one', 5, 0, '0L 0.5R 1R 2L 2.5R 3R 3.5L 4L'),
        skill1: S('Cue', 'buff', 'ally', 0, 1, '0L 0.5R 1R 2L 2.5R 2.75L 3R 4L 5R'),
        skill2: S('Sharp Cutoff', 'hit', 'one', 7.3, 2, '0L 0.5R 1L 2R 2.75L 3R 4L 5R 6L'),
        ult: S('Da Capo', 'encore', 'all', 0, 4, '0L 0.5L 1R 2L 2.5L 3R 3.75L 4R 4.5R 5L 6R')
      }
    }
  };
  // Creatures of the Hush can join the band too.
  HEROES.moth = {
    name: 'Mumblemoth', tag: 'Poison over time', role: 'Duster', maxHp: 105, color: '#7d8bb0', element: 'breeze', creature: true,
    skills: {
      basic: S('Flutter', 'hit', 'one', 5.9, 0, '0L 0.5L 1R 1.5R 2L 2.5L 3R 3.5R'),
      skill1: S('Itchy Dust', 'hit', 'one', 2.2, 1, '0L 0.5L 1R 2L 2.5L 3R 3.75R 4L 5R', { poison: 7 }),
      skill2: S('Dust Cloud', 'hit', 'all', 2, 2, '0L 0.5L 1R 1.5R 2L 2.75R 3L 4R 5L', { poison: 4 }),
      ult: S('Lullaby Swarm', 'hit', 'all', 3.7, 4, '0L 0.5L 1R 1.5R 2L 2.5L 3R 3.75L 4R 4.5R 5L 5.5L 6R', { poison: 12 })
    }
  };
  HEROES.slug = {
    name: 'Static Slug', tag: 'Builds Sparks', role: 'Charger', maxHp: 130, color: '#8fae5a', element: 'boom', creature: true,
    skills: {
      basic: S('Crackle', 'hit', 'one', 4.9, 0, '0L 0.5R 1.5L 2R 2.5L 3R 3.5L 4R'),
      skill1: S('Static Build', 'hit', 'one', 2.6, 1, '0L 0.5R 1.5L 2R 2.75R 3L 3.5R 4L 5R', { gain: 3 }),
      skill2: S('Jolt', 'hit', 'all', 2.9, 2, '0L 0.5R 1.5L 2R 2.75L 3R 3.5L 4R 5.5L 6R'),
      ult: S('Overload', 'hit', 'one', 5.7, 4, '0L 0.5R 1.5L 2R 2.5L 3R 3.75L 4R 4.5L 5.5R 6L', { overload: 0.5 })
    }
  };
  HEROES.wisp = {
    name: 'Tremble Wisp', tag: 'Combo burst', role: 'Flurry', maxHp: 100, color: '#8fd3e0', element: 'twang', creature: true,
    skills: {
      basic: S('Shiver', 'hit', 'one', 5, 0, '0L 0.5R 1R 1.5L 2L 2.5R 3L 3.5R 4L'),
      skill1: S('Cold Flicker', 'hit', 'all', 1.7, 1, '0L 0.5R 1L 1.5L 2R 2.75R 3L 3.5R 4L 5R'),
      skill2: S('Rattle Run', 'hit', 'one', 5, 2, '0L 0.5L 0.75R 1L 1.5R 2L 2.5L 2.75R 3L 3.5R 4L 5R'),
      ult: S('Shatter', 'hit', 'one', 4.6, 4, '0L 0.5R 0.75L 1R 1.5L 2R 2.5L 2.75R 3L 4R 4.5L 5R 6L:2', { burst: 0.05 })
    }
  };
  HEROES.golem = {
    name: 'Mute Golem', tag: 'Tank, draws attacks', role: 'Wall', maxHp: 150, color: '#8a8378', element: 'boom', creature: true,
    skills: {
      basic: S('Slam', 'hit', 'one', 5.6, 0, '0L:2 1R 1.5R 2.5L 3R 3.5L 4L'),
      skill1: S('Pebble Toss', 'hit', 'one', 3.9, 1, '0L 1R 1.5L 2L 2.75L 3R 4L 5R'),
      skill2: S('Quake Step', 'hit', 'all', 3.1, 2, '0L:1 0.5R 1R 2L:1 2.5R 3R 3.75R 4L 5R'),
      ult: S('Stone Wall', 'taunt', 'self', 0, 4, '0L:1 0.5R 1.5R 2L:1 2.5R 3.5R 4L 4.75R 5L 6R', { guard: 0.5 })
    }
  };
  var ROSTER = ['kettle', 'reed', 'chime', 'brio', 'tamba', 'mira', 'aria', 'baton', 'moth', 'slug', 'wisp', 'golem'];
  var DEFAULT_PARTY = ['kettle', 'reed', 'chime'];
  var PARTY_SIZE = 3;
  var ENCORE_NEEDS = 0.5; // Da Capo works if at least half its notes land
  var POISON_TURNS = 3;
  var BURST_CAP = 30; // combo notes a burst can cash in

  // Foes with a hero kit pick Q/W/E/R from a Spark pool of their own (start
  // 2, max 6). A foe move deals its signature attack's damage times this.
  var FOE_SCALE = { basic: 1, skill1: 0.9, skill2: 1.3, ult: 1.7 };
  var FOE_SPREAD = 0.45;   // a foe move that hits the whole band: per hero
  var FOE_SUPPORT = 1;     // a foe heal or shield: power per note of its pattern
  var FOE_BUFF = 0.4;      // a foe cue: the next attack of a teammate +40%
  var FOE_BURST = 1.5;     // a foe combo burst: flat x1.5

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
      attack: { name: 'Shiver', tag: 'SHIVER: three in a row', pattern: P('0L 0.5L 1R') }
    },
    golem: {
      name: 'Mute Golem', maxHp: 360, damage: 46, color: '#8a8378', element: 'boom', size: 1.2,
      attack: { name: 'Slam', tag: 'SLAM: hold it!', pattern: P('0L:2') }
    },
    lull: {
      name: 'Lady Lull', maxHp: 1100, damage: 20, color: '#5b4a8a', element: 'twang', size: 1.4, boss: true, shifts: true,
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

  // Band members can be fought too. As a foe each one has more HP and a
  // signature attack of its own (its Q); W, E and R are its hero skills,
  // played against you as attacks you block, or cast on its side.
  var FOE_SIGNATURES = {
    kettle: { name: 'Drum Roll', tag: 'ROLL: speeds up', pattern: '0L 1L 1.5L 1.75L 2R' },
    reed: { name: 'Swirl', tag: 'SWIRL: left, right, left, right', pattern: '0L 0.5R 1L 1.5R' },
    chime: { name: 'Ding-Dong', tag: 'DING-DONG: a fake, then the real one', pattern: '0Lx 0.5L 1Rx 1.5R' },
    brio: { name: 'Long Bow', tag: 'LONG BOW: two holds', pattern: '0L:1 1.5R:1' },
    tamba: { name: 'Shake', tag: 'SHAKE: short, long, short', pattern: '0L 0.5R 1.5L 2R' },
    mira: { name: 'Blare', tag: 'BLARE: one, then two', pattern: '0R 1L 1.5L' },
    aria: { name: 'Trill', tag: 'TRILL: quick swaps', pattern: '0L 0.5R 0.75L 1R' },
    baton: { name: 'Count-In', tag: 'COUNT-IN: skip two, hit two', pattern: '0Lx 1Lx 2R 2.5R' }
  };
  var FOE_HP = 1.8;      // a band member as a foe has this much more HP
  var FOE_PER_TURN = 30; // and its signature attack deals about this much in all

  function realNotes(pattern) {
    return pattern.filter(function (p) { return !p.decoy; }).length;
  }

  Object.keys(FOE_SIGNATURES).forEach(function (id) {
    var h = HEROES[id], sig = FOE_SIGNATURES[id];
    var pattern = P(sig.pattern);
    ENEMIES[id] = {
      name: h.name, maxHp: Math.round(h.maxHp * FOE_HP), damage: Math.round(FOE_PER_TURN / realNotes(pattern)),
      color: h.color, element: h.element, size: 1, hero: true,
      attack: { name: sig.name, tag: sig.tag, pattern: pattern }
    };
  });
  // Every foe who is also a hero fights with its hero kit.
  Object.keys(ENEMIES).forEach(function (id) { if (HEROES[id]) ENEMIES[id].kit = true; });

  var WAVES = [
    { bpm: 100, enemies: ['moth', 'moth'] },
    { bpm: 106, enemies: ['moth', 'slug'] },
    { bpm: 112, enemies: ['wisp', 'slug', 'wisp'] },
    { bpm: 116, enemies: ['golem', 'wisp', 'moth'] },
    // The rivals: three band members who play for the Hush, kits and all.
    { bpm: 120, enemies: ['kettle', 'chime', 'mira'], rivals: true },
    { bpm: 124, enemies: ['lull'] }
  ];

  // Custom battle: pick 1 to 3 foes of any kind, with at most one boss.
  // Same order as the band select, so a key means the same character on both
  // screens; the boss comes last.
  var ENEMY_ORDER = ROSTER.concat(['lull']);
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
    for (var j = 0; j < WAVES.length; j++) if (WAVES[j].rivals) return j; // any other band member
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

  // Share of notes hit Great or Perfect: only those earn Sparks.
  function sharpShare(grades) {
    if (!grades.length) return 0;
    return grades.filter(function (g) { return g === 'great' || g === 'perfect'; }).length / grades.length;
  }

  // Sparks earned by a skill that can earn up to `gain`, counting only Great
  // and Perfect notes. A skill that earns 3 gets one each at 25%, 50% and 75%.
  function sparksEarned(gain, grades) {
    var share = sharpShare(grades);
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
    return { id: id, name: d.name, hp: d.maxHp, maxHp: d.maxHp, acted: false, shield: 0, reflect: false, buff: 0, regen: null, taunt: 0, weak: 0, poison: null, stunned: false, stunImmune: false, satOut: false };
  }

  function makeEnemy(type, index) {
    var d = ENEMIES[type];
    return { uid: type + index, type: type, name: d.name, hp: d.maxHp, maxHp: d.maxHp, stunned: false, element: d.element, weak: 0, poison: null,
      shield: 0, reflect: false, buff: 0, regen: null, taunt: 0 };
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
      foeSparks: SPARK_START,
      casts: [], // foe moves cast with no notes (heals, shields...), as events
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
    state.foeSparks = SPARK_START;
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
      h.acted = false; h.shield = 0; h.reflect = false; h.taunt = 0; h.satOut = false;
      if (h.stunned && alive(h)) {
        // Stunned by a foe: sits this turn out, and can't be stunned again
        // until it has played.
        h.acted = true; h.satOut = true; h.stunned = false; h.stunImmune = true;
        events.push({ type: 'skip', side: 'hero', id: h.id });
      } else h.stunImmune = false;
      if (h.poison && alive(h)) {
        var hurt = Math.min(h.hp, h.poison.amount);
        h.hp -= hurt;
        events.push({ type: 'damage', side: 'hero', id: h.id, amount: hurt, grade: 'poison' });
        h.poison.turns -= 1;
        if (h.poison.turns <= 0) h.poison = null;
        if (h.hp <= 0) knockOut(h, events);
      }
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
  function restedHp(h) {
    if (h.hp <= 0) return Math.round(h.maxHp * REVIVE_FRACTION);
    return Math.min(h.maxHp, h.hp + Math.round(h.maxHp * WAVE_HEAL_FRACTION));
  }

  function nextWave(state) {
    state.heroes.forEach(function (h) { h.hp = restedHp(h); });
    startWave(state, state.wave + 1);
  }

  // A campaign as plain data, to go on with later (null for a custom battle,
  // which is one fight). Kept when a wave is cleared: the save is the start of
  // the next one, with the band rested.
  function saveRun(state) {
    if (state.custom || isLastWave(state)) return null;
    var stats = {};
    for (var k in state.stats) stats[k] = state.stats[k];
    return {
      wave: state.wave + 1, party: state.heroes.map(function (h) { return h.id; }),
      hp: state.heroes.map(restedHp),
      sparks: state.sparks, bestCombo: state.bestCombo, stats: stats
    };
  }

  // The same in the middle of a fight, to go on with this very turn: also
  // what has happened to each fighter. (null when the fight is decided.)
  var MARKS = ['shield', 'reflect', 'buff', 'regen', 'taunt', 'weak', 'poison', 'stunned', 'stunImmune'];
  function pickMarks(u, more) {
    var out = {};
    MARKS.concat(more).forEach(function (k) { if (u[k]) out[k] = u[k]; });
    return out;
  }

  function saveBattle(state) {
    if (state.custom || partyDown(state) || waveCleared(state)) return null;
    return {
      wave: state.wave, party: state.heroes.map(function (h) { return h.id; }),
      hp: state.heroes.map(function (h) { return h.hp; }),
      sparks: state.sparks, bestCombo: state.bestCombo, stats: state.stats,
      battle: {
        combo: state.combo, foeSparks: state.foeSparks,
        heroes: state.heroes.map(function (h) { return pickMarks(h, ['acted', 'satOut']); }),
        foes: state.enemies.map(function (e) { return pickMarks(e, ['hp', 'element', 'phase']); })
      }
    };
  }

  // Put saved marks back on a fresh fighter. False if they make no sense.
  function putMarks(u, m) {
    if (!m || typeof m !== 'object') return false;
    function amount(k, max) { return m[k] === undefined || (typeof m[k] === 'number' && m[k] >= 0 && m[k] <= max); }
    function ticking(k) { return m[k] === undefined || (!!m[k] && wholeUpTo(m[k].amount, 9999) && wholeUpTo(m[k].turns, 9)); }
    if (!amount('shield', 9999) || !amount('buff', 1) || !amount('taunt', 1) || !amount('weak', 1) || !ticking('regen') || !ticking('poison')) return false;
    ['shield', 'buff', 'taunt', 'weak'].forEach(function (k) { u[k] = m[k] || 0; });
    ['regen', 'poison'].forEach(function (k) { u[k] = m[k] ? { amount: m[k].amount, turns: m[k].turns } : null; });
    ['reflect', 'stunned', 'stunImmune'].forEach(function (k) { u[k] = !!m[k]; });
    return true;
  }

  function loadBattle(state, run) {
    var b = run.battle;
    if (!wholeUpTo(b.combo, Infinity) || !wholeUpTo(b.foeSparks, SPARK_MAX)) return null;
    if (!Array.isArray(b.heroes) || b.heroes.length !== PARTY_SIZE || !Array.isArray(b.foes) || b.foes.length !== state.enemies.length) return null;
    var ok = state.heroes.every(function (h, i) {
      if (!putMarks(h, b.heroes[i])) return false;
      h.acted = !!b.heroes[i].acted;
      h.satOut = !!b.heroes[i].satOut;
      return true;
    }) && state.enemies.every(function (e, i) {
      var m = b.foes[i];
      if (!putMarks(e, m) || !wholeUpTo(m.hp || 0, e.maxHp) || !ELEMENTS[m.element]) return false;
      e.hp = m.hp || 0;
      e.element = m.element;
      if (m.phase === PHASE_TWO && ENEMIES[e.type].phase2) e.phase = PHASE_TWO;
      return true;
    });
    if (!ok || partyDown(state) || waveCleared(state)) return null;
    state.combo = b.combo;
    state.foeSparks = b.foeSparks;
    return state;
  }

  function wholeUpTo(n, max) { return typeof n === 'number' && n >= 0 && n <= max && Math.floor(n) === n; }

  // The state a saved run stands for, or null when it isn't a valid one
  // (it comes from browser storage, so nothing in it is taken for granted).
  function loadRun(run, seed) {
    if (!run || !validParty(run.party) || !wholeUpTo(run.wave, WAVES.length - 1)) return null;
    if (!Array.isArray(run.hp) || run.hp.length !== PARTY_SIZE || !wholeUpTo(run.sparks, SPARK_MAX)) return null;
    var state = newGame(seed, run.party);
    for (var i = 0; i < PARTY_SIZE; i++) {
      // Nobody starts a wave fallen, but in the middle of a fight they can be.
      if (!wholeUpTo(run.hp[i], state.heroes[i].maxHp) || (run.hp[i] === 0 && !run.battle)) return null;
    }
    state.sparks = run.sparks;
    if (wholeUpTo(run.bestCombo, Infinity)) state.bestCombo = run.bestCombo;
    for (var k in state.stats) if (run.stats && wholeUpTo(run.stats[k], Infinity)) state.stats[k] = run.stats[k];
    startWave(state, run.wave);
    state.heroes.forEach(function (h, i) { h.hp = run.hp[i]; });
    return run.battle ? loadBattle(state, run) : state;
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
      power = power * (1 + skill.overload * overloaded);
    }
    if (skill.burst) power = power * (1 + skill.burst * Math.min(state.combo, BURST_CAP));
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

  // The foe a single hit lands on: the chosen one, the next one if it already
  // fell, or the one whose Stone Wall pulls every single hit onto itself.
  function struckFoe(state, uid) {
    var living = livingEnemies(state);
    var wall = living.filter(function (x) { return x.taunt > 0; })[0];
    if (wall) return wall;
    var t = findEnemy(state, uid);
    return t && alive(t) ? t : living[0] || null;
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

    if (first.kind === 'hit' && actor) { actor.buff = 0; actor.weak = 0; } // the cue and the rattle are used up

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
        var again = state.heroes.filter(function (h) { return alive(h) && h.id !== first.actor && h.acted && !h.satOut; });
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
          var one = struckFoe(state, first.targetUid);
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
      var amount = Math.round((skill.regenPower || skill.power) * per);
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
          var e = struckFoe(state, first.targetUid);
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
    state.enemies.forEach(function (e) { e.shield = 0; e.reflect = false; e.taunt = 0; });
    livingEnemies(state).forEach(function (e) {
      if (e.poison) {
        damageEnemy(e, e.poison.amount, 'poison', null, events);
        if (e.poison) e.poison.turns -= 1;
        if (e.poison && e.poison.turns <= 0) e.poison = null;
      }
      if (e.regen && alive(e)) {
        var amt = Math.min(e.maxHp - e.hp, e.regen.amount);
        e.hp += amt;
        events.push({ type: 'heal', side: 'enemy', id: e.uid, amount: amt, regen: true });
        e.regen.turns -= 1;
        if (e.regen.turns <= 0) e.regen = null;
      }
    });
    return events;
  }

  // Enemy turn: each living enemy acts in turn. A plain enemy plays its
  // attack pattern against one hero. A foe with a hero kit picks Q/W/E/R
  // (see foeMove): attacks become notes to block, support moves are cast at
  // once and listed in state.casts as events. Stunned enemies skip their
  // turn and recover, and can't be stunned again until they have attacked.
  // The first note of each attack carries `tag`, the tell shown on screen.
  function buildEnemyPhrase(state) {
    var notes = [];
    var cursor = 0;
    var acted = [];
    var encore = null; // the foe who called Da Capo
    state.casts = [];
    function attackWith(e, key) {
      var d = ENEMIES[e.type];
      var move = key ? foeMove(state, e, key) : { attack: attackOf(e), raw: d.damage };
      if (move.cast) { if (move.encore) encore = e; return; }
      var attack = move.attack;
      var raw = Math.round(move.raw * (1 - (e.weak || 0)) * (1 + (e.buff || 0)));
      e.weak = 0; // the rattle wears off once it has attacked
      e.buff = 0; // and so does a cue
      var heroes = livingHeroes(state);
      var target = heroes[Math.floor(state.rng() * heroes.length)];
      var wall = heroes.filter(function (h) { return h.taunt > 0; })[0];
      if (wall) target = wall;
      var mirror = state.rng() < 0.5;
      var real = realNotes(attack.pattern);
      var end = 0, k = 0;
      attack.pattern.forEach(function (p, i) {
        var lane = mirror ? (p.lane === 'L' ? 'R' : 'L') : p.lane;
        // A ramp makes later hits heavier (same total).
        var r = raw;
        if (move.ramp && !p.decoy) {
          r = Math.round(raw * (1 + move.ramp * k) / (1 + move.ramp * (real - 1) / 2));
          k++;
        }
        notes.push({
          beat: cursor + p.beat, lane: lane, hold: p.hold, decoy: !!p.decoy, kind: 'block',
          attacker: e.uid, heroId: move.spread ? null : (target ? target.id : null), raw: r,
          spread: !!move.spread, status: move.status || null, gale: !!move.gale,
          move: key || 'basic', gain: move.gain || 0,
          tag: i === 0 ? attack.tag : null
        });
        end = Math.max(end, p.beat + (p.hold || 0));
      });
      // Leave a beat of rest, then start the next attack on a half-bar so
      // every attack lines up with the music's kick and snare.
      cursor += 2 * Math.ceil((Math.ceil(end) + 1) / 2);
      // A shifting boss changes element after each attack (shown on screen).
      if (d.shifts) e.nextElement = nextElement(e.element);
    }
    livingEnemies(state).forEach(function (e) {
      if (e.stunned) { e.stunned = false; e.stunImmune = true; return; }
      e.stunImmune = false;
      attackWith(e, ENEMIES[e.type].kit ? chooseFoeMove(state, e) : null);
      acted.push(e);
    });
    // A foe's Da Capo: every teammate who already attacked plays its Q again.
    if (encore) {
      acted.forEach(function (e) {
        if (e === encore || !alive(e)) return;
        state.casts.push({ type: 'encore', side: 'enemy', id: e.uid });
        attackWith(e, ENEMIES[e.type].kit ? 'basic' : null);
      });
    }
    return notes;
  }

  // Which move a foe with a kit plays: its ult when it can, often Skill 2 or
  // Skill 1 when it has the Sparks and the move would help, else Q.
  function chooseFoeMove(state, e) {
    var kit = HEROES[e.type].skills;
    var order = [['ult', 1], ['skill2', 0.6], ['skill1', 0.5]];
    for (var i = 0; i < order.length; i++) {
      var key = order[i][0], sk = kit[key];
      if (sk.cost > state.foeSparks || !foeMoveHelps(state, e, sk)) continue;
      if (state.rng() < order[i][1]) return key;
    }
    return 'basic';
  }

  function foeMoveHelps(state, e, sk) {
    var team = livingEnemies(state);
    var others = team.filter(function (x) { return x !== e; });
    if (sk.kind === 'heal') {
      if (sk.revive && state.enemies.some(function (x) { return !alive(x) && ENEMIES[x.type] && !ENEMIES[x.type].boss; })) return true;
      return team.some(function (x) { return x.hp < x.maxHp * 0.6; });
    }
    if (sk.kind === 'buff' || sk.kind === 'encore') return others.length > 0;
    if (sk.kind === 'taunt') return others.length > 0 && e.hp > e.maxHp * 0.5;
    return true;
  }

  // Play one kit move as a foe. Spends the foe Sparks. Returns either an
  // attack ({attack, raw, spread, status, ramp, gale, gain}) or {cast:true}
  // for a move that takes effect at once (its events go in state.casts).
  function foeMove(state, e, key) {
    var d = ENEMIES[e.type];
    var sk = HEROES[e.type].skills[key];
    state.foeSparks -= sk.cost;
    var casts = state.casts;
    if (key === 'basic') return { attack: d.attack, raw: d.damage, gain: sk.gain };
    var n = sk.pattern.length;
    var team = livingEnemies(state);
    if (sk.kind === 'heal') {
      var amount = Math.round(sk.power * n * FOE_SUPPORT);
      var who;
      if (sk.target === 'ally') {
        var down = sk.revive ? state.enemies.filter(function (x) { return !alive(x) && !ENEMIES[x.type].boss; })[0] : null;
        who = [down || team.slice().sort(function (a, b) { return a.hp / a.maxHp - b.hp / b.maxHp; })[0]];
      } else who = team;
      who.forEach(function (x) {
        if (!alive(x)) {
          x.hp = Math.round(x.maxHp * SKILL_REVIVE_FRACTION);
          casts.push({ type: 'revive', side: 'enemy', id: x.uid, amount: x.hp });
          return;
        }
        var amt = Math.min(x.maxHp - x.hp, amount);
        x.hp += amt;
        casts.push({ type: 'heal', side: 'enemy', id: x.uid, amount: amt });
        if (sk.regen) {
          x.regen = { amount: Math.round(sk.power * 1.2), turns: sk.regen };
          casts.push({ type: 'regen', side: 'enemy', id: x.uid, amount: x.regen.amount, turns: sk.regen });
        }
      });
      return { cast: true };
    }
    if (sk.kind === 'shield') {
      team.forEach(function (x) {
        x.shield += Math.round(sk.power * n * FOE_SUPPORT);
        if (sk.reflect) x.reflect = true;
        casts.push({ type: 'shield', side: 'enemy', id: x.uid, amount: x.shield, reflect: x.reflect });
      });
      return { cast: true };
    }
    if (sk.kind === 'buff') {
      var mate = team.filter(function (x) { return x !== e; })[0];
      mate.buff = Math.max(mate.buff || 0, FOE_BUFF);
      casts.push({ type: 'buff', side: 'enemy', id: mate.uid, amount: Math.round(FOE_BUFF * 100) });
      return { cast: true };
    }
    if (sk.kind === 'encore') {
      casts.push({ type: 'encore-call', side: 'enemy', id: e.uid });
      return { cast: true, encore: true };
    }
    if (sk.kind === 'taunt') {
      e.taunt = sk.guard;
      casts.push({ type: 'taunt', side: 'enemy', id: e.uid, amount: Math.round(sk.guard * 100) });
      return { cast: true };
    }
    // An attack: about the signature's damage times FOE_SCALE, spread over
    // the move's real notes. Moves that hit all hit every hero for less.
    var total = d.damage * realNotes(d.attack.pattern) * FOE_SCALE[key];
    if (sk.overload) { total *= 1 + sk.overload * state.foeSparks; state.foeSparks = 0; }
    if (sk.burst) total *= FOE_BURST;
    var raw = total / realNotes(sk.pattern) * (sk.target === 'all' ? FOE_SPREAD : 1);
    var status = null;
    if (sk.stun) status = { stun: true };
    else if (sk.weaken) status = { weaken: sk.weaken };
    else if (sk.poison) status = { poison: Math.round(sk.poison * 1.2) };
    return {
      attack: { name: sk.name, tag: foeTag(sk), pattern: sk.pattern },
      raw: Math.round(raw), spread: sk.target === 'all', status: status,
      ramp: sk.ramp || 0, gale: !!sk.gale, gain: sk.gain
    };
  }

  // The tell for a foe's kit move: its name and what to watch for.
  function foeTag(sk) {
    var t = sk.name.toUpperCase() + ': ';
    if (sk.stun) t += 'miss one and you are stunned';
    else if (sk.weaken) t += 'miss one and you hit softer';
    else if (sk.poison) t += 'miss one and the dust stays';
    else if (sk.gale) t += 'everyone is weak to it';
    else if (sk.ramp) t += 'heavier and heavier';
    else if (sk.target === 'all') t += 'hits the whole band';
    else if (sk.pattern.some(function (p) { return p.hold; })) t += 'hold it!';
    else t += 'block them all';
    return t;
  }

  // After the enemy phrase: foes earn Sparks from Q and W for hits that got
  // through (Good blocks and misses), the way the band does for landed notes.
  function finishEnemyPhrase(state, notes) {
    var events = [];
    var byFoe = {};
    notes.forEach(function (n) {
      if (n.kind !== 'block' || !n.gain || n.decoy) return;
      var k = n.attacker + ':' + n.move;
      (byFoe[k] = byFoe[k] || []).push(n);
    });
    Object.keys(byFoe).forEach(function (k) {
      var list = byFoe[k];
      // Mirrors the band's rule: a foe's note counts as its Great when your
      // block was only Good or missed, and as a miss when you blocked it Great
      // or Perfect.
      var through = list.map(function (n) { return n.foeGrade === 'good' || n.foeGrade === 'miss' || !n.foeGrade ? 'great' : 'miss'; });
      var earned = Math.min(sparksEarned(list[0].gain, through), SPARK_MAX - state.foeSparks);
      if (earned > 0) {
        state.foeSparks += earned;
        events.push({ type: 'sparks', side: 'enemy', id: list[0].attacker, amount: earned });
      }
    });
    return events;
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
    hero.weak = 0;
    hero.poison = null;
    hero.stunned = false;
    hero.regen = null;
    hero.shield = 0;
    hero.reflect = false;
    events.push({ type: 'ko', side: 'hero', id: hero.id });
  }

  function damageEnemy(e, amount, grade, edge, events) {
    var dmg = Math.min(e.hp, amount);
    e.hp -= dmg;
    events.push({ type: 'damage', side: 'enemy', id: e.uid, amount: dmg, grade: grade, edge: edge });
    if (e.hp <= 0) {
      // Nothing stays on a fallen foe: a revive brings it back clean.
      e.shield = 0; e.reflect = false; e.buff = 0; e.regen = null; e.taunt = 0;
      e.weak = 0; e.poison = null; e.stunned = false; e.stunImmune = false;
      events.push({ type: 'ko', side: 'enemy', id: e.uid });
    } else checkPhase(e, events);
  }

  // A boss with a second phase enters it once its HP falls to the mark.
  function checkPhase(e, events) {
    var p2 = ENEMIES[e.type].phase2;
    if (!p2 || e.phase === PHASE_TWO || e.hp > e.maxHp * p2.at) return;
    e.phase = PHASE_TWO;
    e.phaseTurns = 0;
    events.push({ type: 'phase', side: 'enemy', id: e.uid, phase: PHASE_TWO });
  }

  // One enemy hit landing on one hero after the block is judged.
  function blockHit(state, note, grade, attacker, hero, events) {
    var attEl = attacker.element, heroDefEl = HEROES[hero.id].element;
    var edgeMult = note.gale ? ADVANTAGE : elementMult(attEl, heroDefEl);
    // Pressing a decoy hurts as much as missing a real hit.
    var raw = blockedDamage(note.raw * edgeMult * (1 - (hero.taunt || 0)), note.decoy ? 'miss' : grade);
    var soaked = Math.min(hero.shield, raw);
    hero.shield -= soaked;
    var taken = Math.min(hero.hp, raw - soaked);
    hero.hp -= taken;
    events.push({
      type: 'block', side: 'hero', id: hero.id, amount: taken, soaked: soaked, grade: grade,
      attacker: attacker.uid, fooled: !!note.decoy, edge: raw > 0 ? (note.gale ? 'strong' : elementEdge(attEl, heroDefEl)) : null
    });
    if (soaked > 0 && hero.reflect) damageEnemy(attacker, soaked, grade, null, events);
    if (hero.hp <= 0) { knockOut(hero, events); return; }
    // A foe move's extra lands on a hero who misses one of its notes.
    var st = note.status;
    if (!st || grade !== 'miss') return;
    if (st.stun && !hero.stunImmune && !hero.stunned) {
      hero.stunned = true;
      events.push({ type: 'stun', side: 'hero', id: hero.id });
    }
    if (st.weaken && !hero.weak) {
      hero.weak = st.weaken;
      events.push({ type: 'weaken', side: 'hero', id: hero.id, amount: Math.round(st.weaken * 100) });
    }
    if (st.poison && !(hero.poison && hero.poison.amount >= st.poison)) {
      hero.poison = { amount: st.poison, turns: POISON_TURNS };
      events.push({ type: 'poison', side: 'hero', id: hero.id, amount: st.poison, turns: POISON_TURNS });
    }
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
        var t = struckFoe(state, note.targetUid);
        targets = t ? [t] : [];
      }
      // Combo and streak counted before this note, so the first gets no bonus.
      var combo = grade === 'miss' ? 0 : state.combo - 1;
      var power = note.power * (1 + (note.ramp || 0) * (grade === 'miss' ? 0 : state.streak - 1));
      var actor = findHero(state, note.actor);
      var buff = actor ? actor.buff : 0;
      var weak = actor ? actor.weak || 0 : 0;
      var heroEl = HEROES[note.actor] ? HEROES[note.actor].element : null;
      targets.forEach(function (e) {
        var enemyEl = e.element;
        var edgeMult = note.gale ? ADVANTAGE : elementMult(heroEl, enemyEl);
        var edge = note.gale ? 'strong' : elementEdge(heroEl, enemyEl);
        var amount = noteDamage(power, grade, combo, edgeMult * (1 + buff) * (1 - weak) * (1 - (e.taunt || 0)));
        // A foe's shield soaks the hit first; a mirror shield hits back.
        var soaked = Math.min(e.shield || 0, amount);
        if (soaked > 0) {
          e.shield -= soaked;
          amount -= soaked;
          events.push({ type: 'soak', side: 'enemy', id: e.uid, amount: soaked });
          if (e.reflect && actor && alive(actor)) {
            var back = Math.min(actor.hp, soaked);
            actor.hp -= back;
            events.push({ type: 'damage', side: 'hero', id: actor.id, amount: back, grade: 'reflect' });
            if (actor.hp <= 0) knockOut(actor, events);
          }
        }
        damageEnemy(e, amount, grade, grade === 'miss' ? null : edge, events);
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
      note.foeGrade = note.decoy ? (grade === 'miss' ? 'perfect' : 'miss') : grade;
      if (!attacker || !alive(attacker)) return events;
      var struck;
      if (note.spread) struck = livingHeroes(state);
      else {
        var hero = findHero(state, note.heroId);
        if (!hero || !alive(hero)) hero = livingHeroes(state)[0];
        struck = hero ? [hero] : [];
      }
      if (!struck.length) return events;
      if (note.decoy && grade !== 'miss') {
        struck.forEach(function (h) { events.push({ type: 'dodge', side: 'hero', id: h.id, amount: 0, grade: grade }); });
        return events;
      }
      struck.forEach(function (h) { blockHit(state, note, grade, attacker, h, events); });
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
    validParty: validParty, newGame: newGame, startWave: startWave, nextWave: nextWave, saveRun: saveRun, saveBattle: saveBattle, loadRun: loadRun,
    startPlayerTurn: startPlayerTurn,
    livingHeroes: livingHeroes, livingEnemies: livingEnemies, readyHeroes: readyHeroes,
    waveCleared: waveCleared, partyDown: partyDown, isLastWave: isLastWave,
    skillOf: skillOf, canUse: canUse, allyChoices: allyChoices, suggestAlly: suggestAlly,
    findHero: findHero, findEnemy: findEnemy, stunnedSkippers: stunnedSkippers, settleShifts: settleShifts, nextElement: nextElement,
    beginHeroAction: beginHeroAction, finishHeroAction: finishHeroAction,
    buildEnemyPhrase: buildEnemyPhrase, beginEnemyTurn: beginEnemyTurn, finishEnemyPhrase: finishEnemyPhrase,
    chooseFoeMove: chooseFoeMove, FOE_SIGNATURES: FOE_SIGNATURES, FOE_SCALE: FOE_SCALE, applyNote: applyNote
  };
});
