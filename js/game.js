/*
 * Pulse Parade: screens, input, battle flow and drawing.
 * Rules live in combat.js, timing in rhythm.js, sound in audio.js.
 */
(function () {
  'use strict';

  var R = window.Rhythm;
  var C = window.Combat;

  // ---- Layout and look --------------------------------------------------------
  var W = 960, H = 600;
  var HIT_X = 150;              // where notes should be hit
  var SPAWN_X = 930;            // where notes appear
  var APPROACH = 1.6;           // seconds a note takes to cross the highway
  var SPEED = (SPAWN_X - HIT_X) / APPROACH;
  var HIGHWAY = { top: 392, bottom: 548, left: 20, right: 940 };
  var LANE_Y = { L: 432, R: 508 };
  var LANE_KEY = { L: 'F', R: 'J' };
  var LANE_COLOR = { L: '#ffb347', R: '#6ec6ff' };
  var GRADE_TEXT = { perfect: 'PERFECT!', great: 'GREAT', good: 'GOOD', miss: 'MISS' };
  var GRADE_COLOR = { perfect: '#ffe066', great: '#7ee081', good: '#7ec8ff', miss: '#ff6b6b' };
  var KEY_LANES = { f: 'L', d: 'L', j: 'R', k: 'R' };
  var SKILL_KEY = { q: 'basic', w: 'skill1', e: 'skill2', r: 'ult' };
  var SKILL_LETTER = { basic: 'Q', skill1: 'W', skill2: 'E', ult: 'R' };
  // Keys that pick the cards on the band and opponent screens, in order.
  var PICK_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '='];
  var SKILL_LABEL = { basic: 'Basic', skill1: 'Skill 1', skill2: 'Skill 2', ult: 'Ultimate' };
  var SPARK_COLOR = '#ffd84a';
  var SETTINGS_KEY = 'pulseParade.settings.v1';
  var SETTINGS_VERSION = 2;     // 2: the clock allows for the time a sound takes to rise
  var RUN_KEY = 'pulseParade.run.v1';
  var DEFAULT_FOES = ['moth', 'slug'];
  var GROUND_Y = 290;
  var TIMING_MIN = 12;          // presses needed before the results talk about your timing
  var TIMING_OFF = 0.01;        // seconds off the beat worth correcting
  var STALL_MS = 500;           // the sound may take this long to start again
  var RESUME_COUNT = 3;         // counted before a paused phrase goes on ...
  var RESUME_COUNT_MS = 600;    // ... this long each

  var appEl = document.getElementById('app');
  var canvas = document.getElementById('stage');
  var g = canvas.getContext('2d');
  var menuEl = document.getElementById('menu');
  var screenEl = document.getElementById('screen');
  var hintsEl = document.getElementById('hints');
  var hintsBtn = document.getElementById('hints-btn');
  var muteBtn = document.getElementById('mute-btn');
  var padEls = document.querySelectorAll('.pad');

  var music = new window.Music();
  var settings = loadSettings();
  applyAudio();

  var game = {
    mode: 'title',       // title | select | foes | calibrate | choose | phrase | between | waveclear | victory | defeat
    paused: false,
    pausedAt: 0,         // performance.now() when the pause began
    stalledAt: null,     // performance.now() when the sound clock stopped by itself
    countdown: null,     // performance.now() when a paused phrase goes on (still paused until then)
    state: null,         // Combat state
    heroId: null,        // hero picked in the menu
    targetUid: null,     // enemy picked as target
    allyPick: null,      // { key, allyId } while picking a bandmate for a skill
    phrase: null,        // { notes, kind, end }
    next: null,          // { at, fn } delayed step between phrases
    floaters: [],
    judgement: null,
    timing: [],          // how late each press of this fight landed (seconds, negative = early)
    banner: null,
    anims: {},           // per combatant: { bump, flash, ko } (performance.now() ms)
    padLit: { L: 0, R: 0 },
    padHeld: { L: false, R: false },
    heldBy: { L: {}, R: {} }, // the keys and fingers down on each lane
    calib: null,
    phaseShift: null,    // a boss that just entered phase 2 (banner and tempo wait for the phrase to end)
    pick: [],            // heroes ticked on the select screen
    custom: false,       // Custom battle (one fight) instead of the campaign
    foes: []             // opponents lined up for a custom battle
  };

  // ---- Settings -----------------------------------------------------------------

  function loadSettings() {
    var s = { version: SETTINGS_VERSION, offsetMs: 0, musicVolume: 0.8, sfxVolume: 0.9, muted: false, hints: !touchOnly(), party: C.DEFAULT_PARTY.slice(), foes: DEFAULT_FOES.slice() };
    try {
      var saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
      if (saved) for (var k in s) if (k in saved) s[k] = saved[k];
      // Numbers come back as numbers in range, whatever was stored: one bad
      // value here would break the timing or the sound for good.
      s.offsetMs = inRange(s.offsetMs, -200, 200, 0);
      s.musicVolume = inRange(s.musicVolume, 0, 1, 0.8);
      s.sfxVolume = inRange(s.sfxVolume, 0, 1, 0.9);
      s.muted = s.muted === true;
      // A calibrated offset from before version 2 has those 10 ms in it.
      if (saved && saved.version !== SETTINGS_VERSION) {
        if (s.offsetMs) s.offsetMs -= window.Music.SOUND_DELAY * 1000;
        s.version = SETTINGS_VERSION;
      }
      // Older saves had one volume for everything.
      if (saved && 'volume' in saved && !('musicVolume' in saved)) s.musicVolume = s.sfxVolume = inRange(saved.volume, 0, 1, 0.8);
      if (!C.validParty(s.party)) s.party = C.DEFAULT_PARTY.slice();
      if (!C.validFoes(s.foes)) s.foes = DEFAULT_FOES.slice();
    } catch (e) { /* storage blocked: use defaults */ }
    return s;
  }

  function inRange(v, lo, hi, otherwise) {
    return typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : otherwise;
  }

  // A phone or tablet: the controls panel (mostly keys) starts closed there.
  function touchOnly() {
    return !!(window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches);
  }

  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }
  }

  // The campaign is saved as each wave is cleared, so an older run stays
  // until a new one has got somewhere.
  function saveRun(run) {
    if (!run) return;
    try { localStorage.setItem(RUN_KEY, JSON.stringify(run)); } catch (e) { /* ignore */ }
  }

  // The saved campaign as a fresh state, or null.
  function savedRun() {
    try { return C.loadRun(JSON.parse(localStorage.getItem(RUN_KEY) || 'null')); } catch (e) { return null; }
  }

  // Keep the fight as it stands, so a page that reloads (or is closed) goes on
  // from this very turn. Called before a skill is paid for and once a move is
  // over: a skill cut off in the middle was never used, and its Sparks are
  // still there. A new campaign leaves the old save alone until its first move.
  function keepBattle() {
    if (game.moved) saveRun(C.saveBattle(game.state));
  }

  function clearRun() {
    try { localStorage.removeItem(RUN_KEY); } catch (e) { /* ignore */ }
  }

  function settingsHtml() {
    return '<div class="settings">' +
      '<label for="offset">Timing offset</label>' +
      '<input id="offset" type="range" min="-200" max="200" step="5" value="' + settings.offsetMs + '">' +
      '<span id="offset-val">' + offsetLabel() + '</span>' +
      volumeRow('music', 'Music', settings.musicVolume) +
      volumeRow('sfx', 'Effects', settings.sfxVolume) +
      '<label for="muted">Mute (M)</label>' +
      '<input id="muted" type="checkbox"' + (settings.muted ? ' checked' : '') + '>' +
      '<span></span>' +
      '</div>';
  }

  function volumeRow(id, label, v) {
    return '<label for="' + id + '-vol">' + label + '</label>' +
      '<input id="' + id + '-vol" type="range" min="0" max="1" step="0.05" value="' + v + '">' +
      '<span id="' + id + '-vol-val">' + Math.round(v * 100) + '%</span>';
  }

  function applyAudio() {
    music.setLevels(settings.musicVolume, settings.sfxVolume, settings.muted);
    if (muteBtn) {
      muteBtn.textContent = settings.muted ? '\u{1F507}' : '\u{1F50A}';
      muteBtn.title = (settings.muted ? 'Sound off' : 'Sound on') + ' (M to toggle)';
    }
  }

  function setMuted(on) {
    settings.muted = on;
    applyAudio();
    saveSettings();
    var box = document.getElementById('muted');
    if (box) box.checked = on;
  }

  function offsetLabel() {
    var v = settings.offsetMs;
    return (v > 0 ? '+' : '') + v + ' ms';
  }

  function setHints(show) {
    settings.hints = show;
    hintsEl.classList.toggle('hidden', !show);
    saveSettings();
  }

  // ---- Screens --------------------------------------------------------------------

  // On small windows a screen covers everything (see style.css), except
  // when the pads are needed with it (`padsLive`: calibration).
  function showScreen(html, padsLive) {
    screenEl.innerHTML = html;
    screenEl.classList.remove('hidden');
    appEl.classList.add('screen-open');
    appEl.classList.toggle('pads-live', !!padsLive);
  }

  function hideScreen() {
    appEl.classList.remove('screen-open');
    screenEl.classList.add('hidden');
    screenEl.innerHTML = '';
  }

  function showTitle() {
    game.mode = 'title';
    game.state = null;
    game.phrase = null;
    hideMenu();
    music.stop();
    music.silence();
    var run = savedRun();
    showScreen(
      '<h1>PULSE PARADE</h1>' +
      '<p>The Hush has stolen the festival\'s music. Lead the parade band and play it back, one beat at a time. ' +
      'The closer you land on the beat, the harder your heroes hit.</p>' +
      '<div class="buttons">' +
      (run ? '<button class="primary" data-action="continue">Continue<small>wave ' + (run.wave + 1) + ' of ' + C.WAVES.length + ': ' +
        run.heroes.map(function (h) { return h.name; }).join(', ') + '</small></button>' : '') +
      '<button' + (run ? '' : ' class="primary"') + ' data-action="select">' + (run ? 'New campaign' : 'Campaign') +
      '<small>' + (C.WAVES.length - 1) + ' waves and the boss</small></button>' +
      '<button data-action="custom">Custom battle<small>pick your band and your opponents</small></button>' +
      '<button data-action="calibrate">Calibrate timing</button></div>' +
      settingsHtml() +
      '<p style="opacity:.6;font-size:.85em">If hits feel early or late, calibrate once or move the offset.</p>'
    );
  }

  // ---- Hero select -------------------------------------------------------------------

  function showSelect(custom) {
    music.init();
    game.custom = !!custom;
    game.mode = 'select';
    game.state = null;
    hideMenu();
    music.stop();
    if (!C.validParty(game.pick)) game.pick = settings.party.slice();
    renderSelect();
  }

  // A card says only who a character is; the panel under the roster gives
  // the four moves of the one you point at (or picked last).
  function renderSelect() {
    var cards = C.ROSTER.map(function (id, i) {
      var h = C.HEROES[id];
      var on = game.pick.indexOf(id) >= 0;
      var el = C.ELEMENTS[h.element];
      return '<button class="hero-card' + (on ? ' on' : '') + (id === selectFocus() ? ' focus' : '') +
        '" data-action="pick" data-id="' + id + '" style="--c:' + h.color + '">' +
        '<span class="num">' + (PICK_KEYS[i] || '') + '</span><b>' + h.name + '</b>' +
        '<span class="elem" style="--e:' + el.color + '">' + el.name + '</span>' +
        '<span class="tag">' + h.tag + '</span></button>';
    }).join('');
    var ready = game.pick.length === C.PARTY_SIZE;
    var band = game.pick.map(function (id) {
      var h = C.HEROES[id];
      return '<span style="color:' + h.color + '">' + h.name + '</span>';
    });
    while (band.length < C.PARTY_SIZE) band.push('<span class="empty">?</span>');
    var next = game.custom
      ? '<button class="primary" data-action="foes"' + (ready ? '' : ' disabled') + '>Next: opponents</button>'
      : '<button class="primary" data-action="start"' + (ready ? '' : ' disabled') + '>March!</button>';
    showScreen(
      '<h2>Pick your band</h2>' +
      '<p class="mode-tag">' + (game.custom ? 'Custom battle, step 1 of 2' : 'Campaign') + '</p>' +
      '<p>Choose ' + C.PARTY_SIZE + ' of the ' + C.ROSTER.length + ' (click, or keys 1-9, 0, - and =).</p>' +
      '<p class="lineup">Your band: ' + band.join(' &middot; ') + '</p>' +
      '<p class="cycle">' + cycleHtml() + '</p>' +
      '<div class="roster">' + cards + '</div>' +
      '<div class="detail">' + heroDetail(selectFocus()) + '</div>' +
      '<div class="buttons dock">' + next + '<button data-action="title">Back</button></div>'
    );
  }

  function selectFocus() {
    return game.focus || game.pick[game.pick.length - 1] || C.ROSTER[0];
  }

  // One line per move: key, name, cost, what it does.
  function heroDetail(id) {
    var h = C.HEROES[id];
    var lines = C.SKILL_KEYS.map(function (key) {
      var sk = h.skills[key];
      var cost = sk.cost ? ' <small>' + sk.cost + ' Spark' + (sk.cost > 1 ? 's' : '') + '</small>' : '';
      return '<li><b>' + SKILL_LETTER[key] + '</b> ' + sk.name + cost + ': ' + skillText(sk) + '</li>';
    }).join('');
    return '<p><b style="color:' + h.color + '">' + h.name + '</b>, ' + h.role.toLowerCase() + ', ' + h.maxHp + ' HP</p><ul>' + lines + '</ul>';
  }

  // Pointing at a card shows its moves.
  function focusCard(id) {
    if (game.mode !== 'select' || !C.HEROES[id] || game.focus === id) return;
    game.focus = id;
    renderSelect();
  }

  function togglePick(id) {
    var i = game.pick.indexOf(id);
    if (i >= 0) game.pick.splice(i, 1);
    else if (game.pick.length < C.PARTY_SIZE) game.pick.push(id);
    game.focus = id;
    renderSelect();
  }

  // ---- Opponent select (custom battle) ------------------------------------------------

  function showFoes() {
    if (!C.validParty(game.pick)) return;
    settings.party = game.pick.slice();
    saveSettings();
    game.mode = 'foes';
    if (!C.validFoes(game.foes)) game.foes = settings.foes.slice();
    renderFoes();
  }

  // The key that adds a foe: the band select's key for a band member, B for the boss.
  function foeKey(type, i) {
    return C.ENEMIES[type].boss ? 'B' : PICK_KEYS[i];
  }

  function foeText(type) {
    var d = C.ENEMIES[type];
    return d.attack.tag.replace(/^[A-Z -]+: /, '');
  }

  // The longer story of a foe, shown when you hover its card.
  function foeTitle(type) {
    var d = C.ENEMIES[type];
    var t = d.maxHp + ' HP, hits for ' + d.damage;
    if (d.kit) t += '. Also plays its W, E and R: ' + C.HEROES[type].skills.ult.name;
    if (d.shifts) t += '. Changes element after each attack';
    return t;
  }

  function renderFoes() {
    var full = game.foes.length >= C.MAX_FOES;
    var hasBoss = game.foes.some(function (f) { return C.ENEMIES[f].boss; });
    var cards = C.ENEMY_ORDER.map(function (type, i) {
      var d = C.ENEMIES[type];
      var el = C.ELEMENTS[d.element];
      var n = game.foes.filter(function (f) { return f === type; }).length;
      var off = full || (d.boss && hasBoss);
      return '<button class="hero-card foe-card' + (n ? ' on' : '') + '" data-action="addfoe" data-id="' + type + '" style="--c:' + d.color + '"' +
        (off ? ' disabled' : '') +
        ' title="' + foeTitle(type) + '">' +
        '<span class="num">' + foeKey(type, i) + (n ? ' &times;' + n : '') + '</span><b>' + d.name + '</b>' +
        '<span class="elem" style="--e:' + el.color + '">' + el.name + '</span>' +
        '<span class="tag">' + (d.boss ? 'Boss: ' : '') + d.attack.name + ', ' + foeText(type) + '</span>' +
        '</button>';
    }).join('');
    var slots = [];
    for (var k = 0; k < C.MAX_FOES; k++) {
      var f = game.foes[k];
      slots.push(f
        ? '<button class="slot" data-action="dropfoe" data-i="' + k + '" style="--c:' + C.ENEMIES[f].color + '">' + C.ENEMIES[f].name + ' <small>remove</small></button>'
        : '<span class="slot empty">empty</span>');
    }
    var band = game.pick.map(function (id) { return C.HEROES[id].name; }).join(', ');
    showScreen(
      '<h2>Pick your opponents</h2>' +
      '<p class="mode-tag">Custom battle, step 2 of 2</p>' +
      '<p>Add 1 to ' + C.MAX_FOES + ' foes (click, or the key on the card; Backspace removes the last). One boss at most.</p>' +
      '<p class="lineup">' + band + ' vs</p>' +
      '<div class="slots">' + slots.join('') + '</div>' +
      '<div class="roster foes">' + cards + '</div>' +
      '<div class="buttons dock"><button class="primary" data-action="fight"' + (C.validFoes(game.foes) ? '' : ' disabled') + '>Fight!</button>' +
      '<button data-action="randomfoes">Random</button>' +
      '<button data-action="custom">Back</button></div>'
    );
  }

  function addFoe(type) {
    if (!C.ENEMIES[type]) return;
    var next = game.foes.concat([type]);
    if (!C.validFoes(next)) return;
    game.foes = next;
    renderFoes();
  }

  function dropFoe(i) {
    if (i < 0 || i >= game.foes.length) return;
    game.foes.splice(i, 1);
    renderFoes();
  }

  function randomFoes() {
    game.foes = C.randomFoes(Math.random);
    renderFoes();
  }

  function startCustom() {
    if (!C.validParty(settings.party) || !C.validFoes(game.foes)) return;
    music.init();
    hideScreen();
    game.custom = true;
    settings.foes = game.foes.slice();
    saveSettings();
    game.state = C.newGame(undefined, settings.party, game.foes);
    game.phaseShift = null;
    game.floaters = [];
    game.anims = {};
    game.timing = [];
    startWaveMusic();
    showBanner('Custom battle', game.state.enemies.map(function (e) { return e.name; }).join(', '));
    enterChoose();
  }

  function startGame() {
    game.custom = false;
    music.init();
    hideScreen();
    if (C.validParty(game.pick)) { settings.party = game.pick.slice(); saveSettings(); }
    game.state = C.newGame(undefined, settings.party);
    game.moved = false; // see keepBattle
    game.phaseShift = null;
    game.floaters = [];
    game.anims = {};
    game.timing = [];
    startWaveMusic();
    showBanner('Wave 1', C.WAVES[0].enemies.length + ' foes of the Hush appear');
    enterChoose();
  }

  // Go on with the saved campaign: from the turn it was left in, or from the
  // start of its wave.
  function continueRun() {
    var s = savedRun();
    if (!s) { showTitle(); return; }
    music.init();
    hideScreen();
    game.custom = false;
    game.pick = s.heroes.map(function (h) { return h.id; });
    game.state = s;
    game.moved = true;
    game.phaseShift = null;
    game.floaters = [];
    game.anims = {};
    game.timing = [];
    startWaveMusic();
    showBanner('Wave ' + (s.wave + 1), 'The parade picks up where it left off');
    enterChoose();
  }

  function startWaveMusic() {
    var w = C.currentWave(game.state);
    music.start(w.bpm, w.song);
  }

  function showWaveClear() {
    game.mode = 'waveclear';
    saveRun(C.saveRun(game.state));
    hideMenu();
    showScreen(
      '<h2>Wave ' + (game.state.wave + 1) + ' cleared!</h2>' +
      '<p>The band catches its breath: everyone heals a little, and anyone who fell gets back up.</p>' +
      '<div class="buttons"><button class="primary" data-action="nextwave">Next wave</button></div>'
    );
  }

  // How you land on the beat over the fight, with a button to correct the
  // offset when you are off to one side.
  function timingHtml() {
    if (game.timing.length < TIMING_MIN) return '';
    var off = R.median(game.timing);
    var ms = Math.round(Math.abs(off) * 1000);
    return '<p class="timing" id="timing-line">' + (Math.abs(off) < TIMING_OFF
      ? 'Your hits sit right on the beat.'
      : 'You usually hit about ' + ms + ' ms ' + (off > 0 ? 'late' : 'early') + '. <button data-action="tune">Correct the offset</button>') + '</p>';
  }

  function tuneOffset() {
    var off = R.median(game.timing);
    if (off === null) return;
    setOffset(settings.offsetMs + off * 1000);
    game.timing = [];
    var line = document.getElementById('timing-line');
    if (line) line.textContent = 'Timing offset is now ' + offsetLabel() + '.';
  }

  function setOffset(ms) {
    settings.offsetMs = Math.max(-200, Math.min(200, Math.round(ms / 5) * 5));
    saveSettings();
  }

  function statsHtml() {
    var s = game.state.stats;
    return '<div class="stats">' +
      ['perfect', 'great', 'good', 'miss'].map(function (k) {
        return '<div style="color:' + GRADE_COLOR[k] + '"><b>' + s[k] + '</b>' + GRADE_TEXT[k].replace('!', '') + '</div>';
      }).join('') +
      '<div><b>' + game.state.bestCombo + '</b>BEST COMBO</div></div>' + timingHtml();
  }

  // Result of a custom battle: play the same fight again or change the teams.
  function showResult(won) {
    game.mode = won ? 'victory' : 'defeat';
    hideMenu();
    var s = game.state;
    var heroes = s.heroes.map(function (h) { return h.name; }).join(', ');
    var foes = s.enemies.map(function (e) { return e.name; }).join(', ');
    showScreen(
      (won ? '<h1>YOU WIN!</h1>' : '<h2>Your band fell silent...</h2>') +
      '<p class="big">' + heroes + ' vs ' + foes + '</p>' +
      statsHtml() +
      '<div class="buttons"><button class="primary" data-action="rematch">Rematch</button>' +
      '<button data-action="custom">Change teams</button>' +
      '<button data-action="title">Title</button></div>'
    );
  }

  function showVictory() {
    if (game.state.custom) { showResult(true); return; }
    clearRun();
    game.mode = 'victory';
    hideMenu();
    showScreen(
      '<h1>THE MUSIC IS BACK!</h1>' +
      '<p class="big">Lady Lull is silenced and the festival plays on.</p>' +
      statsHtml() +
      '<div class="buttons"><button class="primary" data-action="start">Play again</button>' +
      '<button data-action="select">Change band</button>' +
      '<button data-action="title">Title</button></div>'
    );
  }

  function showDefeat() {
    if (game.state.custom) { showResult(false); return; }
    // Continuing later is worth the same as Retry: this wave with a fresh band.
    var s = game.state;
    saveRun({ wave: s.wave, party: s.heroes.map(function (h) { return h.id; }), hp: s.heroes.map(function (h) { return h.maxHp; }),
      sparks: C.SPARK_START, bestCombo: s.bestCombo, stats: s.stats });
    game.mode = 'defeat';
    hideMenu();
    showScreen(
      '<h2>The parade fell silent...</h2>' +
      '<p>The Hush won this round. Try the wave again with a fresh band.</p>' +
      statsHtml() +
      '<div class="buttons"><button class="primary" data-action="retry">Retry this wave</button>' +
      '<button data-action="title">Title</button></div>'
    );
  }

  function retryWave() {
    var s = game.state;
    s.heroes.forEach(function (h) { h.hp = h.maxHp; h.buff = 0; h.regen = null; });
    s.sparks = C.SPARK_START;
    s.combo = 0;
    C.startWave(s, s.wave);
    game.phaseShift = null;
    game.anims = {};
    hideScreen();
    startWaveMusic();
    showBanner('Wave ' + (s.wave + 1), 'Again, with feeling');
    enterChoose();
  }

  function inBattle() {
    return game.mode === 'choose' || game.mode === 'phrase' || game.mode === 'between';
  }

  function pause() {
    if (game.countdown) game.countdown = null; // paused again during the count
    else if (game.paused || !inBattle()) return;
    else {
      game.paused = true;
      game.pausedAt = performance.now();
      music.suspend();
    }
    hideMenu();
    showScreen(
      '<h2>Paused</h2>' + settingsHtml() +
      '<div class="buttons"><button class="primary" data-action="resume">Resume</button>' +
      '<button data-action="title">Quit to title' + (game.state.wave > 0 ? '<small>Continue takes you back to this wave</small>' : '') + '</button></div>'
    );
  }

  function resume() {
    if (!game.paused || game.countdown) return;
    hideScreen();
    // In the middle of a phrase, count down first: notes may be right on the line.
    if (game.mode === 'phrase') { game.countdown = performance.now() + RESUME_COUNT * RESUME_COUNT_MS; return; }
    unpause();
  }

  function unpause() {
    var away = performance.now() - game.pausedAt;
    game.paused = false;
    game.countdown = null;
    // Delayed steps and banners wait out the pause.
    if (game.next) game.next.at += away;
    if (game.banner) game.banner.at += away;
    music.resume();
    if (game.mode === 'phrase') {
      // A long note goes on only if its key is down again by now.
      ['L', 'R'].forEach(function (lane) { if (!game.padHeld[lane]) letGo(lane, music.audibleTime()); });
    }
    if (game.mode === 'choose') renderMenu();
  }

  // ---- Calibration ------------------------------------------------------------------

  function startCalibration() {
    music.init();
    music.stop();
    hideMenu();
    if (settings.muted || settings.sfxVolume === 0) {
      game.mode = 'title';
      showScreen(
        '<h2>Calibrate timing</h2><p>You tap along to clicks, and the sound is off.</p>' +
        '<div class="buttons"><button class="primary" data-action="soundon">Turn it on and start</button>' +
        '<button data-action="title">Back</button></div>'
      );
      return;
    }
    var spb = 0.6;
    var t0 = music.ctx.currentTime + 1.0;
    var clicks = [];
    for (var i = 0; i < 12; i++) {
      var t = t0 + i * spb;
      music.tick(t, i < 4);
      if (i >= 4) clicks.push(t);
    }
    game.mode = 'calibrate';
    game.calib = { clicks: clicks, taps: [], t0: t0, spb: spb, end: t0 + 11 * spb + 0.6 };
    showScreen(
      '<h2>Calibrate timing</h2>' +
      '<p>Listen to 4 high clicks, then tap <b>F</b>, <b>J</b> or a pad exactly on each of the next 8 clicks. Go by ear.</p>' +
      '<p class="big" id="calib-count">Get ready...</p>' +
      '<div class="buttons"><button data-action="title">Cancel</button></div>',
      true
    );
  }

  function soundOnAndCalibrate() {
    if (settings.sfxVolume === 0) settings.sfxVolume = 0.5;
    setMuted(false);
    startCalibration();
  }

  function updateCalibration(t) {
    var c = game.calib;
    var k = Math.floor((t - c.t0) / c.spb);
    var label = document.getElementById('calib-count');
    if (label) label.textContent = k < 0 ? 'Get ready...' : k < 4 ? 'Listen: ' + (k + 1) : 'Tap! ' + Math.min(8, k - 3) + ' / 8';
    if (t > c.end) finishCalibration();
  }

  function finishCalibration() {
    var c = game.calib;
    game.calib = null;
    game.mode = 'title';
    var off = R.calibrationOffset(c.taps, c.clicks);
    if (off === null || c.taps.length < 4) {
      showScreen(
        '<h2>Calibrate timing</h2><p>I didn\'t catch enough taps near the clicks. Try once more.</p>' +
        '<div class="buttons"><button class="primary" data-action="calibrate">Try again</button>' +
        '<button data-action="title">Back</button></div>'
      );
      return;
    }
    setOffset(off * 1000);
    var ms = Math.round(Math.abs(off) * 1000);
    var how = ms < 5 ? 'right on the click' : ms + ' ms ' + (off > 0 ? 'late' : 'early');
    showScreen(
      '<h2>Calibrated</h2><p>Your taps land ' + how + '. The game now allows for that (offset ' + offsetLabel() + ').</p>' +
      '<div class="buttons"><button class="primary" data-action="title">Done</button>' +
      '<button data-action="calibrate">Try again</button></div>'
    );
  }

  // ---- Choosing actions -------------------------------------------------------------

  function enterChoose() {
    var s = game.state;
    keepBattle();
    game.mode = 'choose';
    game.allyPick = null;
    var ready = C.readyHeroes(s);
    if (!ready.length) { startEnemyTurn(); return; }
    var current = C.findHero(s, game.heroId);
    if (!current || current.hp <= 0 || current.acted) game.heroId = ready[0].id;
    fixTarget();
    renderMenu();
  }

  function fixTarget() {
    var e = C.findEnemy(game.state, game.targetUid);
    if (!e || e.hp <= 0) {
      var living = C.livingEnemies(game.state);
      game.targetUid = living.length ? living[0].uid : null;
    }
  }

  function skillTargetText(skill) {
    if (skill.kind === 'heal') {
      if (skill.target === 'ally') return skill.revive ? 'heals or revives one bandmate' : 'heals one bandmate';
      if (skill.regen) return 'heals the band, then again for ' + skill.regen + ' turns';
      return skill.revive ? 'heals the band, revives the fallen' : 'heals the band';
    }
    if (skill.kind === 'shield') return skill.reflect ? 'shields that hit back' : 'shields the band';
    if (skill.kind === 'buff') return 'next attack of a bandmate +20-50%';
    if (skill.kind === 'encore') return 'the rest of the band plays again';
    if (skill.kind === 'taunt') return 'every enemy attacks it, for ' + Math.round(skill.guard * 100) + '% less';
    var t = skill.target === 'all' ? 'hits all enemies' : 'hits one enemy';
    if (skill.pattern.some(function (p) { return p.hold; })) t += ', hold notes';
    return t;
  }

  // Description with the twist, if the skill has one.
  function skillText(skill) {
    if (skill.ramp) return 'one enemy, grows with every hit in a row';
    if (skill.stun === 'all') return 'hits all; all Great or better stuns them';
    if (skill.stun) return 'all Great or better stuns';
    if (skill.overload) return 'one enemy; every Spark left adds +' + Math.round(skill.overload * 100) + '%';
    if (skill.burst) return 'one enemy; +' + Math.round(skill.burst * 100) + '% per note of combo (up to 30)';
    if (skill.poison) return (skill.target === 'all' ? 'hits all' : 'hits one') + '; dust hurts for 3 turns';
    if (skill.weaken) return 'hits all; their next attack -' + Math.round(skill.weaken * 100) + '%';
    if (skill.gale) return 'hits all; every enemy is weak to it';
    return skillTargetText(skill);
  }

  function costText(skill) {
    return skill.cost ? skill.cost + ' Spark' + (skill.cost > 1 ? 's' : '') : 'free';
  }

  function cycleHtml() {
    return C.ELEMENT_ORDER.map(function (k) {
      var el = C.ELEMENTS[k], beat = C.ELEMENTS[el.beats];
      return '<span style="color:' + el.color + '">' + el.name + '</span> beats <span style="color:' + beat.color + '">' + beat.name + '</span>';
    }).join(' &middot; ') + ' (x' + C.ADVANTAGE + ' damage; x' + C.DISADVANTAGE + ' the other way)';
  }

  function edgeWord(att, def) {
    var e = C.elementEdge(att, def);
    return e === 'strong' ? ' <em class="strong">Strong!</em>' : e === 'weak' ? ' <em class="weak">Weak</em>' : '';
  }

  function renderMenu() {
    var s = game.state;
    var heroDef = C.HEROES[game.heroId];
    var heroes = s.heroes.map(function (h, i) {
      var cls = h.id === game.heroId ? 'active' : (h.acted || h.hp <= 0 ? 'done' : '');
      var note = h.hp <= 0 ? 'down' : h.acted ? 'done' : h.hp + '/' + h.maxHp;
      return '<button class="' + cls + '" data-action="hero" data-id="' + h.id + '"' +
        (h.acted || h.hp <= 0 ? ' disabled' : '') + '><span>' + (i + 1) + ' ' + h.name + '</span><small>' + note + '</small></button>';
    }).join('');
    var pick = game.allyPick;
    var skills = C.SKILL_KEYS.map(function (key) {
      var sk = heroDef.skills[key];
      var usable = C.canUse(s, game.heroId, key);
      var cls = pick && pick.key === key ? ' class="picking"' : '';
      return '<button' + cls + ' data-action="skill" data-skill="' + key + '"' + (usable ? '' : ' disabled') + '>' +
        '<span class="name">' + SKILL_LETTER[key] + ' &middot; ' + sk.name + '</span><span class="cost">' + costText(sk) + '</span>' +
        '<small>' + SKILL_LABEL[key] + (sk.gain ? ', earns up to ' + sk.gain : '') + ': ' + skillText(sk) + '</small></button>';
    }).join('');
    var side;
    if (pick) {
      var ally = C.findHero(s, pick.allyId);
      side = '<span class="target">' + heroDef.skills[pick.key].name + ' on: <b>' + (ally ? ally.name : '-') + '</b><br>' +
        '&larr; &rarr; or click a bandmate<br>Enter or ' + SKILL_LETTER[pick.key] + ' to play, Esc to cancel</span>' +
        '<button data-action="allygo">Play it</button><button data-action="allycancel">Cancel</button>';
    } else {
      var target = C.findEnemy(s, game.targetUid);
      side = '<span class="target">Target: <b>' + (target ? target.name : '-') + '</b>' +
        (target ? edgeWord(heroDef.element, target.element) : '') + '<br>&larr; &rarr; or click</span>' +
        '<button data-action="endturn">X &middot; End turn</button>';
    }
    menuEl.innerHTML =
      '<div class="heroes">' + heroes + '</div>' +
      '<div class="skills">' + skills + '</div>' +
      '<div class="side">' + side + '</div>';
    menuEl.classList.remove('hidden');
    appEl.classList.add('choosing');
  }

  function hideMenu() {
    menuEl.classList.add('hidden');
    appEl.classList.remove('choosing');
  }

  function selectHero(id) {
    var h = C.findHero(game.state, id);
    if (!h || h.hp <= 0 || h.acted) return;
    game.heroId = id;
    game.allyPick = null;
    renderMenu();
  }

  function cycleAlly(dir) {
    var p = game.allyPick;
    var list = C.allyChoices(game.state, game.heroId, p.key);
    if (!list.length) return;
    var idx = 0;
    for (var i = 0; i < list.length; i++) if (list[i].id === p.allyId) idx = i;
    p.allyId = list[(idx + dir + list.length) % list.length].id;
    renderMenu();
  }

  function pickAlly(id) {
    var p = game.allyPick;
    if (!C.allyChoices(game.state, game.heroId, p.key).some(function (h) { return h.id === id; })) return;
    p.allyId = id;
    confirmAlly();
  }

  function confirmAlly() {
    var p = game.allyPick;
    if (!p) return;
    game.allyPick = null;
    playSkill(p.key, p.allyId);
  }

  function cancelAlly() {
    game.allyPick = null;
    renderMenu();
  }

  function cycleTarget(dir) {
    var living = C.livingEnemies(game.state);
    if (!living.length) return;
    var idx = 0;
    for (var i = 0; i < living.length; i++) if (living[i].uid === game.targetUid) idx = i;
    game.targetUid = living[(idx + dir + living.length) % living.length].uid;
    renderMenu();
  }

  // A skill key was pressed: skills aimed at a bandmate ask who first.
  function useSkill(key) {
    var s = game.state;
    var sk = C.HEROES[game.heroId].skills[key];
    if (game.allyPick && game.allyPick.key === key) { confirmAlly(); return; }
    if (s.sparks < sk.cost) {
      showBanner('Not enough Sparks', 'Basic and Skill 1 earn Sparks for Great and Perfect hits');
      return;
    }
    if (!C.canUse(s, game.heroId, key)) return;
    if (sk.target === 'ally') {
      game.allyPick = { key: key, allyId: C.suggestAlly(s, game.heroId, key) };
      renderMenu();
      return;
    }
    game.allyPick = null;
    playSkill(key, null);
  }

  function playSkill(key, allyId) {
    var s = game.state;
    var hero = C.HEROES[game.heroId];
    game.moved = true;
    keepBattle();
    var pattern = C.beginHeroAction(s, game.heroId, key, game.targetUid, allyId);
    if (!pattern) return;
    hideMenu();
    var sk = hero.skills[key];
    startPhrase(pattern, 'hero', hero.name + ': ' + sk.name, 'Hit F / J on the beat');
  }

  function endTurn() {
    game.allyPick = null;
    game.state.heroes.forEach(function (h) { h.acted = true; });
    hideMenu();
    startEnemyTurn();
  }

  function startEnemyTurn() {
    game.moved = true;
    keepBattle();
    showEvents(C.beginEnemyTurn(game.state));
    if (C.waveCleared(game.state)) {
      later(700, C.isLastWave(game.state) ? showVictory : showWaveClear);
      return;
    }
    var boss = game.phaseShift ? C.findEnemy(game.state, game.phaseShift) : null;
    game.phaseShift = null;
    if (boss && boss.hp > 0) {
      phaseBanner(boss);
      later(1400, enemyAttacks);
      return;
    }
    enemyAttacks();
  }

  function phaseBanner(boss) {
    // The tempo change waits until now so no phrase plays across it.
    startWaveMusic();
    var sig = C.ENEMIES[boss.type].phase2.attack;
    showBanner(boss.name + ': phase 2!', 'The tempo rises to ' + C.currentWave(game.state).bpm + ' BPM. Watch for ' + sig.name);
  }

  function enemyAttacks() {
    var stunned = C.stunnedSkippers(game.state).map(function (e) { return e.name; });
    var pattern = C.buildEnemyPhrase(game.state);
    var casts = game.state.casts || [];
    showEvents(casts);
    if (!pattern.length) {
      if (stunned.length) showBanner(stunned.join(' and ') + ' stunned!', 'No attacks this turn');
      else showBanner(castTitle(casts), 'No attacks this turn');
      if (newPlayerTurn()) return;
      later(1200, enterChoose);
      return;
    }
    var sub = 'Block on the beat. Hold long notes, skip grey ones';
    if (stunned.length) sub = stunned.join(' and ') + ' stunned! ' + sub;
    var rivals = game.state.enemies.some(function (e) { return C.ENEMIES[e.type].hero; });
    startPhrase(pattern, 'enemy', rivals ? 'The rivals strike!' : 'The Hush strikes!', sub);
  }

  // A banner line for foes that only cast this turn.
  function castTitle(casts) {
    var e = casts.length ? C.findEnemy(game.state, casts[0].id) : null;
    return e ? e.name + ' plays a support move' : 'The foes hold back';
  }

  // ---- Phrases (the rhythm part) ----------------------------------------------------

  function startPhrase(pattern, kind, title, sub) {
    var now = music.audibleTime();
    var spb = music.secondsPerBeat();
    // Start on the next bar of the music, far enough ahead for notes to scroll in.
    var start = R.nextBeatAfter(now, music.origin, music.bpm, APPROACH + 0.15, 4);
    var notes = R.scheduleNotes(pattern, start, music.bpm);
    // Count in on the beats that are left before it: a whole bar if it fits.
    for (var k = 4; k >= 1; k--) if (start - k * spb > music.ctx.currentTime) music.tick(start - k * spb, k === 1);
    // The song plays on, drums, bass and chords. For the bars the chart needs
    // its melody is the chart's: every real note sounds at its exact time. A
    // fake is a beat the melody leaves out.
    var beats = (R.lastTime(notes) - start) / spb;
    music.playPart(kind === 'enemy' ? 'foe' : pattern[0].skill, start, Math.max(1, Math.ceil((beats + 0.5) / 4)),
      pattern.some(function (n) { return n.beat * 2 % 1 !== 0; }));
    var real = notes.filter(function (n) { return !n.decoy; }).sort(function (a, b) { return a.time - b.time; });
    music.playTune(real.map(function (n) {
      return { lane: n.lane, time: n.time, hold: n.hold ? n.endTime - n.time : 0, voice: chartVoice(n) };
    })).forEach(function (sound, i) { real[i].sound = sound; });
    game.phrase = { notes: notes, kind: kind, end: R.lastTime(notes) };
    game.mode = 'phrase';
    showBanner(title, sub);
  }

  // Whose instrument plays a note: the hero for its own skills, the
  // attacker for a block (band members keep theirs as foes).
  function chartVoice(n) {
    if (n.kind !== 'block') return n.actor;
    var e = C.findEnemy(game.state, n.attacker);
    return e && C.HEROES[e.type] ? e.type : 'foe';
  }

  function offsetSec() { return settings.offsetMs / 1000; }

  // Time on the chart: what the player hears now, moved by the calibration
  // offset. Judging, the scrolling notes and the beat lines all use it, so a
  // press made as a note crosses the line is judged on time.
  function chartTime() { return music.audibleTime() - offsetSec(); }

  // Where a note (or any chart time) sits on the highway at chart time t.
  function timeX(time, t) { return HIT_X + (time - t) * SPEED; }

  function updatePhrase() {
    var p = game.phrase;
    var now = chartTime();
    R.expireNotes(p.notes, now).forEach(resolveNote);
    R.updateHolds(p.notes, now).forEach(resolveNote);
    if (cutShort(p)) { music.silence(); endPhrase(); return; }
    if (p.kind === 'enemy') dropFallen(p);
    if (R.allJudged(p.notes) && now > p.end + 0.35) endPhrase();
  }

  // Nothing left to play for: the whole band fell, or the hero playing did
  // (a foe's mirror shield hits back).
  function cutShort(p) {
    if (C.partyDown(game.state)) return true;
    if (p.kind !== 'hero') return false;
    var actor = C.findHero(game.state, p.notes[0].actor);
    return !!actor && actor.hp <= 0;
  }

  // A foe felled by a mirror shield in the middle of its attack: the rest of
  // its notes never come, and the song leaves them out.
  function dropFallen(p) {
    var dropped = false;
    p.notes.forEach(function (n) {
      var e = n.judged ? null : C.findEnemy(game.state, n.attacker);
      if (!e || e.hp > 0) return;
      n.judged = true; n.holding = false; n.dropped = true;
      n.foeGrade = 'perfect'; // it earns no Sparks from them
      music.dropNote(n.sound);
      dropped = true;
    });
    if (dropped) p.end = Math.min(p.end, Math.max(chartTime(), R.lastTime(p.notes.filter(function (n) { return !n.dropped; }))));
  }

  // `by` is the key or finger. A lane is let go when the last of them lifts,
  // so F can hold a long note while D or a second finger taps.
  function onPress(lane, perfMs, by) {
    game.heldBy[lane][by || 'pad'] = true;
    game.padLit[lane] = performance.now();
    game.padHeld[lane] = true;
    if (game.paused) return;
    if (!music.ctx) return;
    if (game.mode === 'calibrate' && game.calib) {
      game.calib.taps.push(music.perfToContext(perfMs));
      return;
    }
    if (game.mode !== 'phrase') { music.strayTap(); return; }
    var t = music.perfToContext(perfMs) - offsetSec();
    var note = R.judgePress(game.phrase.notes, lane, t);
    if (!note) { music.strayTap(); return; }
    if (!note.decoy) game.timing.push(note.dt);
    if (note.judged) resolveNote(note);
    else game.judgement = { grade: note.pressGrade, at: performance.now(), text: 'HOLD...', side: sideOf(note, note.pressGrade) };
  }

  // Which side of the beat a Great or Good press fell on.
  function sideOf(note, grade) {
    if (note.decoy || note.dt === undefined || (grade !== 'great' && grade !== 'good')) return null;
    return note.dt > 0 ? 'late' : 'early';
  }

  function onRelease(lane, perfMs, by) {
    delete game.heldBy[lane][by || 'pad'];
    if (Object.keys(game.heldBy[lane]).length) return;
    game.padHeld[lane] = false;
    if (game.paused || game.mode !== 'phrase' || !music.ctx) return;
    letGo(lane, music.perfToContext(perfMs));
  }

  // The key of a lane is up at audio time `t`: ends a long note, if one is held.
  function letGo(lane, t) {
    var note = R.releasePress(game.phrase.notes, lane, t - offsetSec());
    if (note) resolveNote(note);
  }

  function resolveNote(note) {
    var events = C.applyNote(game.state, note, note.grade);
    var nowMs = performance.now();
    var label = note.decoy ? (note.grade === 'miss' ? 'FAKED OUT' : 'DODGED') : null;
    if (note.hold && note.grade === 'miss') label = 'LET GO TOO EARLY';
    game.judgement = { grade: note.grade, at: nowMs, text: label, side: note.hold ? null : sideOf(note, note.grade) };
    // A note that went by unpressed stays quiet: it is only known as missed
    // a moment later, and a thud then would be off the beat.
    if (note.grade === 'miss' && note.dt !== undefined) music.wrongSound();
    if (note.kind !== 'block') anim(note.actor).bump = nowMs;
    if (note.kind === 'block') anim(note.attacker).bump = nowMs;
    events.forEach(function (e) {
      var pos = e.side === 'enemy' ? enemyPos(e.id) : heroPos(e.id);
      if (!pos) return;
      if (e.type === 'damage') {
        anim(e.id).flash = nowMs;
        if (!e.amount) floater(pos.x, pos.y - 60, 'miss', '#ff6b6b');
        else if (e.edge === 'strong') floater(pos.x, pos.y - 60, '-' + e.amount + ' Strong!', '#ffb347');
        else if (e.edge === 'weak') floater(pos.x, pos.y - 60, '-' + e.amount + ' Weak', '#b0a8c4');
        else floater(pos.x, pos.y - 60, '-' + e.amount, '#ffffff');
      } else if (e.type === 'heal') {
        if (e.amount) floater(pos.x, pos.y - 60, '+' + e.amount, '#7ee081');
      } else if (e.type === 'revive') {
        floater(pos.x, pos.y - 90, 'BACK UP!', '#7ee081');
      } else if (e.type === 'shield') {
        if (e.amount) floater(pos.x, pos.y - 60, '+' + e.amount + ' shield', '#8fd3ff');
      } else if (e.type === 'dodge') {
        floater(pos.x, pos.y - 60, 'DODGE', '#c9bde6');
      } else if (e.type === 'stun') {
        floater(pos.x, pos.y - 90, 'STUNNED!', '#ffe066');
      } else if (e.type === 'phase') {
        floater(pos.x, pos.y - 110, 'PHASE 2!', '#ff6b6b');
        game.phaseShift = e.id;
      } else if (e.type === 'block') {
        if (e.amount) {
          anim(e.id).flash = nowMs;
          var tail = e.edge === 'strong' ? ' Strong!' : e.edge === 'weak' ? ' Weak' : '';
          floater(pos.x, pos.y - 60, '-' + e.amount + tail, '#ff8f8f');
        }
        else floater(pos.x, pos.y - 60, e.soaked ? 'SHIELD' : 'BLOCK', '#ffe066');
      } else if (e.type === 'ko') {
        anim(e.id).ko = nowMs;
      } else showEvents([e]);
    });
  }

  function endPhrase() {
    var kind = game.phrase.kind;
    if (kind === 'hero') showEvents(C.finishHeroAction(game.state, game.phrase.notes));
    else showEvents(C.finishEnemyPhrase(game.state, game.phrase.notes));
    game.phrase = null;
    var s = game.state;
    var boss = game.phaseShift ? C.findEnemy(s, game.phaseShift) : null;
    game.phaseShift = null;
    if (C.partyDown(s)) { later(600, showDefeat); return; }
    if (C.waveCleared(s)) { later(600, C.isLastWave(s) ? showVictory : showWaveClear); return; }
    if (boss && boss.hp > 0) {
      phaseBanner(boss);
      later(1400, kind === 'enemy' ? function () { if (!newPlayerTurn()) enterChoose(); }
        : C.readyHeroes(s).length ? enterChoose : startEnemyTurn);
      return;
    }
    if (kind === 'enemy') {
      var shifted = C.settleShifts(s);
      if (newPlayerTurn()) return;
      later(300, function () {
        if (shifted.length) {
          showBanner(shifted[0].name + ' shifts to ' + C.ELEMENTS[shifted[0].element].name, 'Your turn: hit her with what beats it');
        } else showBanner('Your turn', 'Pick a hero and a move');
        enterChoose();
      });
    } else if (C.readyHeroes(s).length) {
      later(250, enterChoose);
    } else {
      later(450, startEnemyTurn);
    }
  }

  // Start the band's turn, showing what ticks (healing, dust, a stunned
  // hero sitting out). Returns true when the dust finished the band.
  function newPlayerTurn() {
    showEvents(C.startPlayerTurn(game.state));
    if (!C.partyDown(game.state)) return false;
    later(600, showDefeat);
    return true;
  }

  function showEvents(events) {
    var nowMs = performance.now();
    events.forEach(function (e) {
      var pos = e.side === 'enemy' ? enemyPos(e.id) : heroPos(e.id);
      if (!pos) return;
      if (e.type === 'heal') { if (e.amount) floater(pos.x, pos.y - 60, '+' + e.amount, '#7ee081'); }
      else if (e.type === 'damage') { anim(e.id).flash = nowMs; floater(pos.x, pos.y - 60, '-' + e.amount + (e.grade === 'poison' ? ' dust' : ''), '#c7a6ff'); }
      else if (e.type === 'ko') anim(e.id).ko = nowMs;
      else if (e.type === 'phase') { floater(pos.x, pos.y - 110, 'PHASE 2!', '#ff6b6b'); game.phaseShift = e.id; }
      else if (e.type === 'overload') floater(pos.x, pos.y - 120, 'Overload: +' + e.amount + ' Spark' + (e.amount === 1 ? '' : 's') + ' poured in', SPARK_COLOR);
      else if (e.type === 'poison') floater(pos.x, pos.y - 120, 'Dusted: ' + e.amount + ' x' + e.turns + ' turns', '#c7a6ff');
      else if (e.type === 'regen') floater(pos.x, pos.y - 120, 'Healing ' + e.amount + ' x' + e.turns + ' turns', '#7ee081');
      else if (e.type === 'weaken') floater(pos.x, pos.y - 120, 'Rattled: -' + e.amount + '%', '#ffb347');
      else if (e.type === 'stun') floater(pos.x, pos.y - 90, 'STUNNED!', '#ffe066');
      else if (e.type === 'resist') floater(pos.x, pos.y - 90, 'RESISTED', '#c9bde6');
      else if (e.type === 'sparks') floater(pos.x, pos.y - 120, e.amount ? '+' + e.amount + ' Spark' + (e.amount > 1 ? 's' : '') : 'no Spark', e.amount ? SPARK_COLOR : '#b0a8c4');
      else if (e.type === 'buff') floater(pos.x, pos.y - 120, 'Next hit +' + e.amount + '%', '#ffb347');
      else if (e.type === 'encore') { anim(e.id).bump = nowMs; floater(pos.x, pos.y - 120, 'PLAY AGAIN!', '#7ee081'); }
      else if (e.type === 'fizzle') floater(pos.x, pos.y - 120, (e.skill || 'Da Capo') + ' missed', '#b0a8c4');
      else if (e.type === 'skip') floater(pos.x, pos.y - 90, 'Stunned: sits out', '#ffe066');
      else if (e.type === 'soak') floater(pos.x, pos.y - 90, 'SHIELD -' + e.amount, '#8fd3ff');
      else if (e.type === 'shield') { if (e.amount) floater(pos.x, pos.y - 120, (e.reflect ? 'Mirror ' : '') + 'shield ' + e.amount, '#8fd3ff'); }
      else if (e.type === 'revive') floater(pos.x, pos.y - 90, 'BACK UP!', '#7ee081');
      else if (e.type === 'encore-call') { anim(e.id).bump = nowMs; floater(pos.x, pos.y - 120, 'DA CAPO! Play again', '#ff8f8f'); }
      else if (e.type === 'taunt') floater(pos.x, pos.y - 120, 'Come at me! -' + e.amount + '% damage', '#c9bde6');
    });
  }

  function later(ms, fn) {
    game.mode = 'between';
    game.next = { at: performance.now() + ms, fn: fn };
  }

  // ---- Effects -------------------------------------------------------------------------

  function anim(id) { return game.anims[id] || (game.anims[id] = { bump: 0, flash: 0, ko: 0 }); }

  function floater(x, y, text, color) {
    game.floaters.push({ x: x, y: y, text: text, color: color, at: performance.now() });
  }

  function showBanner(title, sub) {
    game.banner = { title: title, sub: sub || '', at: performance.now() };
  }

  // ---- Positions -------------------------------------------------------------------------

  function heroPos(id) {
    if (!game.state) return null;
    var i = -1;
    game.state.heroes.forEach(function (h, k) { if (h.id === id) i = k; });
    if (i < 0) return null;
    return { x: 120 + i * 120, y: GROUND_Y - (i % 2) * 18 };
  }

  function enemyPos(uid) {
    if (!game.state) return null;
    var list = game.state.enemies;
    for (var i = 0; i < list.length; i++) {
      if (list[i].uid === uid) return { x: 600 + i * 125 + (list.length < 3 ? 60 : 0), y: GROUND_Y - (i % 2) * 18 };
    }
    return null;
  }

  // ---- Drawing ------------------------------------------------------------------------------

  // Give the canvas as many real pixels as it covers on screen (up to 2x),
  // so it stays sharp on phones and high-density displays. Everything is
  // still drawn in 960 x 600 units.
  function fitCanvas() {
    var r = canvas.getBoundingClientRect();
    var k = Math.max(1, Math.min(2, r.width * (window.devicePixelRatio || 1) / W));
    var w = Math.round(W * k);
    if (canvas.width !== w) { canvas.width = w; canvas.height = Math.round(H * k); }
    g.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
  }

  function draw() {
    var nowMs = performance.now();
    var t = music.ctx ? music.audibleTime() : nowMs / 1000;
    var ct = music.ctx ? chartTime() : t;
    var pulse = beatPulse(ct);

    var bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#2b2045');
    bg.addColorStop(0.6, '#3b2a4f');
    bg.addColorStop(1, '#1b1426');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    drawFestival(pulse);

    if (game.state) {
      drawTopBar();
      game.state.heroes.forEach(function (h) { drawHero(h, nowMs, pulse, ct); });
      game.state.enemies.forEach(function (e) { drawEnemy(e, nowMs, t, ct); });
    }
    drawHighway(ct, pulse);
    drawFloaters(nowMs);
    drawJudgement(nowMs);
    drawBanner(nowMs);
    drawCountdown(nowMs);
  }

  // 1 right on a beat, fading to 0 before the next.
  function beatPulse(t) {
    if (!music.playing) return 0;
    var b = (t - music.origin) / music.secondsPerBeat();
    if (b < 0) return 0;
    return Math.max(0, 1 - (b - Math.floor(b)) * 3);
  }

  function drawFestival(pulse) {
    // Lantern string across the sky, glowing on the beat.
    g.strokeStyle = '#00000055';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, 90);
    g.quadraticCurveTo(W / 2, 150, W, 90);
    g.stroke();
    var colors = ['#ffb347', '#6ec6ff', '#b57ee0', '#7ee081'];
    for (var i = 0; i < 13; i++) {
      var x = 40 + i * 73;
      var y = 90 + Math.sin((x / W) * Math.PI) * 30 + 10;
      g.fillStyle = colors[i % 4];
      g.globalAlpha = game.state ? 0.35 + 0.5 * pulse : 0.5;
      g.beginPath(); g.ellipse(x, y, 9, 12, 0, 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
    // Ground.
    g.fillStyle = '#2a2138';
    g.fillRect(0, GROUND_Y + 20, W, HIGHWAY.top - GROUND_Y - 20);
  }

  function drawTopBar() {
    var s = game.state;
    var w = C.currentWave(s);
    g.font = 'bold 20px Trebuchet MS, sans-serif';
    g.textAlign = 'left';
    g.fillStyle = '#f3eefc';
    g.fillText(s.custom ? 'Custom battle' : 'Wave ' + (s.wave + 1) + ' / ' + C.WAVES.length, 20, 34);
    g.font = '14px Trebuchet MS, sans-serif';
    g.fillStyle = '#c9bde6';
    g.fillText(w.bpm + ' BPM', 20, 54);

    // Spark charges: shared by the band.
    var sx0 = 340, step = 40;
    g.fillStyle = '#00000066';
    roundRect(sx0 - 22, 10, step * C.SPARK_MAX + 4, 34, 17); g.fill();
    for (var i = 0; i < C.SPARK_MAX; i++) {
      drawSpark(sx0 + i * step, 27, 12, i < s.sparks);
    }
    g.font = 'bold 13px Trebuchet MS, sans-serif';
    g.textAlign = 'center';
    g.fillStyle = '#f3eefc';
    g.fillText('SPARKS ' + s.sparks + ' / ' + C.SPARK_MAX, sx0 - 20 + step * C.SPARK_MAX / 2, 62);

    if (s.combo > 1) {
      g.textAlign = 'right';
      g.font = 'bold 20px Trebuchet MS, sans-serif';
      g.fillStyle = '#ffe066';
      g.fillText('Combo x' + s.combo, W - 100, 34); // left of the round buttons
    }

    // The foes' own Sparks, when any foe has moves that spend them.
    if (C.livingEnemies(s).some(function (e) { return C.ENEMIES[e.type].kit; })) {
      var fx = W - 30;
      for (var j = C.SPARK_MAX - 1; j >= 0; j--) drawSpark(fx - (C.SPARK_MAX - 1 - j) * 22, 60, 7, j < s.foeSparks);
      g.textAlign = 'right';
      g.font = 'bold 12px Trebuchet MS, sans-serif';
      g.fillStyle = '#ff8f8f';
      g.fillText('FOE SPARKS', fx - C.SPARK_MAX * 22 + 6, 64);
    }
  }

  // A four-point spark, lit or empty.
  function drawSpark(x, y, r, lit) {
    g.save();
    g.translate(x, y);
    g.beginPath();
    for (var k = 0; k < 8; k++) {
      var ang = k * Math.PI / 4 - Math.PI / 2;
      var rr = k % 2 ? r * 0.38 : r;
      g.lineTo(Math.cos(ang) * rr, Math.sin(ang) * rr);
    }
    g.closePath();
    if (lit) { g.fillStyle = SPARK_COLOR; g.fill(); }
    else { g.strokeStyle = '#ffffff44'; g.lineWidth = 1.5; g.stroke(); }
    g.restore();
  }

  // Element badge: a colored disc with its own mark.
  // Boom: a burst. Twang: three strings. Breeze: a wave.
  function drawElement(el, x, y, r) {
    var d = C.ELEMENTS[el];
    if (!d) return;
    g.save();
    g.translate(x, y);
    g.fillStyle = '#1b1426';
    g.beginPath(); g.arc(0, 0, r + 2, 0, Math.PI * 2); g.fill();
    g.fillStyle = d.color;
    g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#1b1426'; g.lineWidth = 2;
    g.beginPath();
    if (el === 'boom') {
      for (var k = 0; k < 4; k++) {
        var a = k * Math.PI / 4;
        g.moveTo(Math.cos(a) * r * 0.6, Math.sin(a) * r * 0.6);
        g.lineTo(-Math.cos(a) * r * 0.6, -Math.sin(a) * r * 0.6);
      }
    } else if (el === 'twang') {
      [-0.4, 0, 0.4].forEach(function (f) { g.moveTo(f * r, -r * 0.6); g.lineTo(f * r, r * 0.6); });
    } else {
      g.moveTo(-r * 0.6, 0);
      g.quadraticCurveTo(-r * 0.3, -r * 0.5, 0, 0);
      g.quadraticCurveTo(r * 0.3, r * 0.5, r * 0.6, 0);
    }
    g.stroke();
    g.restore();
  }

  // A name centred under a fighter, its element badge just left of it.
  function drawName(name, element, x, y) {
    g.fillText(name, x + 9, y);
    drawElement(element, x - textWidth(name, 8) / 2 - 6, y - 5, 7);
  }

  // Width of `text` in the current font (`per` px a letter when unknown).
  function textWidth(text, per) {
    var m = g.measureText(text);
    return m && m.width ? m.width : text.length * per;
  }

  function drawHpBar(x, y, hp, max, color) {
    var w = 80, h = 8;
    g.fillStyle = '#00000088';
    roundRect(x - w / 2, y, w, h, 4); g.fill();
    if (hp > 0) {
      g.fillStyle = color;
      roundRect(x - w / 2, y, Math.max(h, w * hp / max), h, 4); g.fill();
    }
    g.font = '11px Trebuchet MS, sans-serif';
    g.textAlign = 'center';
    g.fillStyle = '#d8cfee';
    g.fillText(hp + ' / ' + max, x, y + 21);
  }

  function shakeOffset(a, nowMs) {
    var since = nowMs - (a ? a.flash : 0);
    return since < 200 ? Math.sin(since / 15) * 5 * (1 - since / 200) : 0;
  }

  function bumpOffset(a, nowMs) {
    var since = nowMs - (a ? a.bump : 0);
    return since < 220 ? Math.sin((since / 220) * Math.PI) * 22 : 0;
  }

  // ---- The closing outline ----------------------------------------------------
  // Whoever performs has an outline of their own shape closing in on them for
  // each coming note. It meets them exactly on the beat: that is when to press.

  var CUE_BEATS = 1.5;  // how long before its note an outline appears
  var CUE_GROW = 0.9;   // how much bigger than the figure it starts
  var CUE_BOX = 240;    // room for the largest figure with its outline
  var CUE_FOOT = 140;   // the figure's origin inside that box, from the top
  var outlines = {};    // drawn once per character, side and lane

  // The outlines around a hero (by id) or a foe (by uid) at chart time t:
  // { lane, scale (1 = right on the figure), alpha }. A fake has none.
  function cuesFor(who, t) {
    if (!game.phrase) return [];
    var lead = CUE_BEATS * music.secondsPerBeat();
    return game.phrase.notes.filter(function (n) {
      if (n.decoy || (n.kind === 'block' ? n.attacker : n.actor) !== who) return false;
      return n.holding || (!n.judged && n.time - t < lead);
    }).map(function (n) {
      var far = n.holding ? 0 : Math.max(0, (n.time - t) / lead);
      return { lane: n.lane, scale: 1 + CUE_GROW * far, alpha: Math.min(1, 1.4 * (1 - far)) };
    });
  }

  // A character's outline in the lane's color, as a picture (null without a
  // page to draw it on, as in the tests).
  function outlineOf(id, dir, lane) {
    var key = id + dir + lane;
    if (key in outlines || !document.createElement) return outlines[key] || null;
    var shape = document.createElement('canvas'), ring = document.createElement('canvas');
    shape.width = shape.height = ring.width = ring.height = CUE_BOX * 2;
    var page = g;
    g = shape.getContext('2d');
    g.scale(2, 2);
    g.translate(CUE_BOX / 2, CUE_FOOT);
    // Several times over, so see-through parts (wings, flames) count too.
    for (var i = 0; i < 5; i++) drawFigure(id, false, false, 0, dir, 0);
    g = page;
    var c = ring.getContext('2d');
    for (i = 0; i < 16; i++) c.drawImage(shape, Math.cos(i * Math.PI / 8) * 7, Math.sin(i * Math.PI / 8) * 7);
    c.globalCompositeOperation = 'source-in';
    c.fillStyle = LANE_COLOR[lane];
    c.fillRect(0, 0, ring.width, ring.height);
    c.globalCompositeOperation = 'destination-out';
    c.drawImage(shape, 0, 0);
    outlines[key] = ring;
    return ring;
  }

  function drawCues(who, id, dir, x, y, t) {
    cuesFor(who, t).forEach(function (cue) {
      var ring = outlineOf(id, dir, cue.lane);
      if (!ring) return;
      g.save();
      g.globalAlpha = cue.alpha;
      g.translate(x, y - 20); // it closes in on the middle of the figure
      g.scale(cue.scale, cue.scale);
      g.drawImage(ring, -CUE_BOX / 2, 20 - CUE_FOOT, CUE_BOX, CUE_BOX);
      g.restore();
    });
  }

  // The performer steps out of the line for the whole phrase (0 to 1).
  function stepOut(a, on, nowMs) {
    var dt = Math.min(0.1, (nowMs - (a.stepAt || nowMs)) / 1000);
    a.stepAt = nowMs;
    a.step = (a.step || 0) + ((on ? 1 : 0) - (a.step || 0)) * Math.min(1, dt * 10);
    return a.step;
  }

  function performing(who) {
    return !!game.phrase && game.phrase.notes.some(function (n) { return (n.kind === 'block' ? n.attacker : n.actor) === who; });
  }

  function drawHero(h, nowMs, pulse, ct) {
    var p = heroPos(h.id);
    var d = C.HEROES[h.id];
    var a = game.anims[h.id];
    var down = h.hp <= 0;
    var out = stepOut(anim(h.id), performing(h.id), nowMs) * 26;
    var x = p.x + out + bumpOffset(a, nowMs) + shakeOffset(a, nowMs);
    var y = p.y - (down ? -14 : pulse * 4);

    // Selection ring, and a green arrow over the bandmate being picked.
    if (game.mode === 'choose' && h.id === game.heroId && !game.paused) {
      g.strokeStyle = '#ffe066';
      g.lineWidth = 3;
      g.beginPath(); g.ellipse(p.x, p.y + 34, 40, 10, 0, 0, Math.PI * 2); g.stroke();
    }
    if (game.mode === 'choose' && game.allyPick && game.allyPick.allyId === h.id && !game.paused) {
      var ay = p.y - 108 + Math.sin(nowMs / 160) * 4;
      g.fillStyle = '#7ee081';
      g.beginPath(); g.moveTo(p.x - 10, ay); g.lineTo(p.x + 10, ay); g.lineTo(p.x, ay + 14); g.closePath(); g.fill();
    }
    g.fillStyle = '#00000044';
    g.beginPath(); g.ellipse(p.x + out, p.y + 34, 34, 8, 0, 0, Math.PI * 2); g.fill();

    g.save();
    g.translate(x, y);
    if (down) { g.rotate(-Math.PI / 2.4); g.globalAlpha = 0.4; }
    else if (h.acted && game.mode === 'choose') g.globalAlpha = 0.6;
    var flash = a && nowMs - a.flash < 120;
    drawFigure(h.id, flash, down, nowMs / 1000, 1);
    g.restore();
    if (!down) drawCues(h.id, h.id, 1, p.x + out, y, ct);

    if (!down) {
      drawBoons(h, x, y, p, 1);
      drawAilments(h, p, 1, nowMs);
    }

    g.font = 'bold 14px Trebuchet MS, sans-serif';
    g.textAlign = 'center';
    g.fillStyle = '#f3eefc';
    drawName(d.name, d.element, p.x, p.y + 60);
    drawHpBar(p.x, p.y + 68, h.hp, h.maxHp, '#7ee081');
  }

  // Good effects on a hero or a foe: shield, cue, stone wall, healing song.
  function drawBoons(u, x, y, p, s) {
    if (u.shield > 0) {
      var ring = u.reflect ? '#ffd84a' : '#8fd3ff';
      g.strokeStyle = ring + 'aa'; g.lineWidth = 3;
      g.beginPath(); g.ellipse(x, y - 22, 46 * s, 62 * s, 0, 0, Math.PI * 2); g.stroke();
      g.font = 'bold 12px Trebuchet MS, sans-serif';
      g.textAlign = 'center';
      g.fillStyle = ring;
      g.fillText((u.reflect ? 'mirror ' : 'shield ') + u.shield, p.x, p.y - 92 * s);
    }
    if (u.buff > 0) {
      // Cue from the conductor: an up arrow and the bonus.
      var bx = p.x + 30, by = p.y - 70 * s;
      g.fillStyle = '#ffb347';
      g.beginPath(); g.moveTo(bx, by - 10); g.lineTo(bx + 8, by); g.lineTo(bx + 3, by); g.lineTo(bx + 3, by + 8);
      g.lineTo(bx - 3, by + 8); g.lineTo(bx - 3, by); g.lineTo(bx - 8, by); g.closePath(); g.fill();
      g.font = 'bold 12px Trebuchet MS, sans-serif';
      g.textAlign = 'left';
      g.fillText('+' + Math.round(u.buff * 100) + '%', bx + 10, by + 4);
    }

    if (u.taunt > 0) {
      // Stone wall: a grey ring the enemies can't look away from.
      g.strokeStyle = '#c9bde6'; g.lineWidth = 4;
      if (g.setLineDash) g.setLineDash([10, 6]);
      g.beginPath(); g.ellipse(x, y - 18, 54 * s, 70 * s, 0, 0, Math.PI * 2); g.stroke();
      if (g.setLineDash) g.setLineDash([]);
    }

    if (u.regen) {
      // Healing song: a green plus and the turns left.
      var rx = p.x - 34, ry = p.y - 70 * s;
      g.fillStyle = '#7ee081';
      g.fillRect(rx - 2, ry - 7, 4, 14); g.fillRect(rx - 7, ry - 2, 14, 4);
      g.font = 'bold 12px Trebuchet MS, sans-serif';
      g.textAlign = 'right';
      g.fillText('x' + u.regen.turns, rx - 9, ry + 4);
    }
  }

  // Bad effects on a hero or a foe: rattled, sleepy dust, stunned.
  function drawAilments(u, p, s, nowMs) {
    if (u.weak) {
      // Rattled: an orange down arrow, its next attack is softer.
      var wx = p.x + 40 * s, wy = p.y - 70 * s;
      g.fillStyle = '#ffb347';
      g.beginPath(); g.moveTo(wx, wy + 10); g.lineTo(wx + 8, wy); g.lineTo(wx + 3, wy); g.lineTo(wx + 3, wy - 8);
      g.lineTo(wx - 3, wy - 8); g.lineTo(wx - 3, wy); g.lineTo(wx - 8, wy); g.closePath(); g.fill();
    }

    if (u.poison) {
      // Sleepy dust: purple specks drifting up, and the turns left.
      g.fillStyle = '#c7a6ff';
      for (var q = 0; q < 4; q++) {
        var dy = ((nowMs / 25 + q * 20) % 60);
        g.beginPath(); g.arc(p.x - 30 * s + q * 6, p.y - 20 - dy, 2.5, 0, Math.PI * 2); g.fill();
      }
      g.font = 'bold 12px Trebuchet MS, sans-serif';
      g.textAlign = 'right';
      g.fillText('x' + u.poison.turns, p.x - 34 * s, p.y - 4);
    }

    if (u.stunned) {
      g.fillStyle = '#ffe066';
      for (var k = 0; k < 3; k++) {
        var ang = nowMs / 300 + k * Math.PI * 2 / 3;
        var sx = p.x + Math.cos(ang) * 28, sy = p.y - 80 * s + Math.sin(ang) * 8;
        g.beginPath(); g.arc(sx, sy, 4, 0, Math.PI * 2); g.fill();
      }
    }
  }

  // A band member in parade uniform, facing right (`dir` -1 faces left).
  function drawBandFigure(id, flash, down, dir) {
    var d = C.HEROES[id];
    g.save();
    g.scale(dir, 1);
    // Legs and body.
    g.fillStyle = '#3a2f55';
    g.fillRect(-14, 14, 10, 20); g.fillRect(4, 14, 10, 20);
    g.fillStyle = flash ? '#ffffff' : d.color;
    roundRect(-26, -26, 52, 46, 16); g.fill();
    // Head.
    g.fillStyle = flash ? '#ffffff' : '#f6d9b8';
    g.beginPath(); g.arc(0, -40, 20, 0, Math.PI * 2); g.fill();
    // Parade hat.
    g.fillStyle = d.color;
    g.fillRect(-14, -70, 28, 14);
    g.fillRect(-20, -58, 40, 5);
    g.fillStyle = '#ffe066';
    g.beginPath(); g.arc(0, -74, 4, 0, Math.PI * 2); g.fill();
    // Eyes.
    g.fillStyle = '#2b2045';
    if (down) { g.fillRect(-9, -43, 7, 2); g.fillRect(3, -43, 7, 2); }
    else { g.beginPath(); g.arc(-7, -42, 3, 0, Math.PI * 2); g.arc(7, -42, 3, 0, Math.PI * 2); g.fill(); }
    drawInstrument(id);
    g.restore();
  }

  // Any character, on either side. Band members face the enemy: right on
  // the band's side (dir 1), left on the enemy side (dir -1). Creatures are
  // drawn as they are; `t` is the time in seconds for their flutter.
  function drawFigure(id, flash, down, t, dir, seed) {
    if (C.HEROES[id] && !C.HEROES[id].creature) drawBandFigure(id, flash, down, dir);
    else drawCreature(id, flash, t, -dir, seed);
  }

  function drawInstrument(id) {
    if (id === 'kettle') {
      g.fillStyle = '#a0522d';
      g.beginPath(); g.ellipse(22, 8, 16, 18, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#f1e3c8';
      g.beginPath(); g.ellipse(22, -6, 16, 6, 0, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#f1e3c8'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(10, -18); g.lineTo(30, -30); g.stroke();
    } else if (id === 'brio') {
      // fiddle and bow
      g.fillStyle = '#8b4a2b';
      g.beginPath(); g.ellipse(22, -10, 10, 15, 0.5, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#3a2416'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(14, -22); g.lineTo(2, -38); g.stroke();
      g.strokeStyle = '#e8dcc0'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(4, 6); g.lineTo(44, -26); g.stroke();
    } else if (id === 'tamba') {
      // tambourine ring with jingles
      g.strokeStyle = '#a5651f'; g.lineWidth = 5;
      g.beginPath(); g.arc(26, -10, 14, 0, Math.PI * 2); g.stroke();
      g.fillStyle = '#e9e1c9';
      g.beginPath(); g.arc(26, -10, 11, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#ffd34d';
      for (var j = 0; j < 5; j++) {
        var ang = j * Math.PI * 2 / 5;
        g.beginPath(); g.arc(26 + Math.cos(ang) * 14, -10 + Math.sin(ang) * 14, 3, 0, Math.PI * 2); g.fill();
      }
    } else if (id === 'mira') {
      // horn: tube into a bell
      g.strokeStyle = '#e0b040'; g.lineWidth = 5;
      g.beginPath(); g.moveTo(8, -34); g.quadraticCurveTo(26, -30, 30, -16); g.stroke();
      g.fillStyle = '#f2c94c';
      g.beginPath(); g.moveTo(24, -18); g.lineTo(46, -2); g.lineTo(34, 8); g.closePath(); g.fill();
    } else if (id === 'reed') {
      g.strokeStyle = '#d9b26a'; g.lineWidth = 5;
      g.beginPath(); g.moveTo(8, -36); g.lineTo(44, -14); g.stroke();
      g.fillStyle = '#5b3d1b';
      for (var i = 0; i < 3; i++) { g.beginPath(); g.arc(22 + i * 8, -27 + i * 5, 1.6, 0, Math.PI * 2); g.fill(); }
    } else if (id === 'aria') {
      // microphone, held up to sing
      g.strokeStyle = '#4a4460'; g.lineWidth = 6; g.lineCap = 'round';
      g.beginPath(); g.moveTo(30, -4); g.lineTo(23, -22); g.stroke();
      g.lineCap = 'butt';
      g.fillStyle = '#d9d6e6';
      g.beginPath(); g.arc(20, -29, 8, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#8f8aa6'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(13, -27); g.lineTo(27, -31); g.moveTo(18, -36); g.lineTo(22, -22); g.stroke();
      g.fillStyle = '#f6d9b8';
      g.beginPath(); g.arc(29, -8, 6, 0, Math.PI * 2); g.fill();
    } else if (id === 'baton') {
      // conductor's baton, raised for the next beat
      g.strokeStyle = '#fff8e6'; g.lineWidth = 3; g.lineCap = 'round';
      g.beginPath(); g.moveTo(30, -12); g.lineTo(50, -52); g.stroke();
      g.lineCap = 'butt';
      g.fillStyle = '#a5651f';
      g.beginPath(); g.ellipse(29, -10, 5, 8, 0.45, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#f6d9b8';
      g.beginPath(); g.arc(29, -6, 6, 0, Math.PI * 2); g.fill();
    } else {
      // chime's bell
      g.fillStyle = '#ffd34d';
      g.beginPath();
      g.moveTo(24, -24); g.quadraticCurveTo(36, -24, 38, 2); g.lineTo(10, 2); g.quadraticCurveTo(12, -24, 24, -24);
      g.fill();
      g.fillStyle = '#b8901f';
      g.beginPath(); g.arc(24, 5, 4, 0, Math.PI * 2); g.fill();
    }
  }

  function drawEnemy(e, nowMs, t, ct) {
    var p = enemyPos(e.uid);
    var d = C.ENEMIES[e.type];
    var a = game.anims[e.uid];
    var alpha = 1;
    if (e.hp <= 0) {
      var since = a ? nowMs - a.ko : 1000;
      if (since > 500) return;
      alpha = 1 - since / 500;
    }
    var x = p.x - bumpOffset(a, nowMs) + shakeOffset(a, nowMs);
    var y = p.y;
    var s = d.size;
    var flash = a && nowMs - a.flash < 120;

    if (e.phase === C.PHASE_TWO && e.hp > 0) {
      // Second phase: a red aura that throbs with the beat.
      var glow = 0.35 + 0.25 * Math.abs(Math.sin(t * Math.PI * C.currentWave(game.state).bpm / 60));
      g.fillStyle = 'rgba(255, 80, 90, ' + glow.toFixed(2) + ')';
      g.beginPath(); g.ellipse(x, y - 10, 62 * s, 70 * s, 0, 0, Math.PI * 2); g.fill();
    }

    g.fillStyle = '#00000044';
    g.beginPath(); g.ellipse(p.x, p.y + 34, 34 * s, 8, 0, 0, Math.PI * 2); g.fill();

    g.save();
    g.globalAlpha = alpha;
    g.translate(x, y);
    drawFigure(e.type, flash, false, t, -1, p.x);
    g.restore();
    if (e.hp > 0) drawCues(e.uid, e.type, -1, p.x, y, ct);

    if (e.hp > 0) {
      drawBoons(e, x, y - 10 * s, p, s);
      drawAilments(e, p, s, nowMs);
    }

    if (e.hp > 0) {
      if (game.mode === 'choose' && e.uid === game.targetUid && !game.paused) {
        var ty = p.y - 96 * s - 14 + Math.sin(nowMs / 160) * 4;
        g.fillStyle = '#ffe066';
        g.beginPath(); g.moveTo(p.x - 10, ty); g.lineTo(p.x + 10, ty); g.lineTo(p.x, ty + 14); g.closePath(); g.fill();
      }
      g.font = 'bold 14px Trebuchet MS, sans-serif';
      g.textAlign = 'center';
      g.fillStyle = '#f3eefc';
      drawName(e.name, e.element, p.x, p.y + 60);
      drawHpBar(p.x, p.y + 68, e.hp, e.maxHp, '#ff6b6b');
    }
  }

  // A creature of the Hush. `seed` varies the bobbing between creatures;
  // `dir` -1 mirrors it (on the band's side it faces the enemy too).
  function drawCreature(type, flash, t, dir, seed) {
    var d = C.ENEMIES[type];
    var alpha = g.globalAlpha;
    var body = flash ? '#ffffff' : d.color;
    var bob = Math.sin(t * 3 + (seed || 0)) * 3;
    g.save();
    g.scale(dir, 1);
    g.fillStyle = body;

    if (type === 'moth') {
      var flap = Math.abs(Math.sin(t * 9)) * 0.6 + 0.4;
      g.globalAlpha = alpha * 0.6;
      g.beginPath(); g.ellipse(-22, -10 + bob, 22 * flap, 30, -0.4, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.ellipse(22, -10 + bob, 22 * flap, 30, 0.4, 0, Math.PI * 2); g.fill();
      g.globalAlpha = alpha;
      g.beginPath(); g.ellipse(0, -4 + bob, 16, 28, 0, 0, Math.PI * 2); g.fill();
      drawEyes(0, -14 + bob, 6);
    } else if (type === 'slug') {
      roundRect(-42, 0, 84, 32, 16); g.fill();
      g.beginPath(); g.arc(-26, 4, 22, 0, Math.PI * 2); g.fill();
      g.strokeStyle = body; g.lineWidth = 3;
      g.beginPath(); g.moveTo(-32, -14); g.lineTo(-38, -32); g.moveTo(-20, -14); g.lineTo(-16, -32); g.stroke();
      g.strokeStyle = '#e8f37a'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(0, 8); g.lineTo(8, 2); g.lineTo(14, 12); g.lineTo(24, 4); g.stroke();
      drawEyes(-26, 0, 5);
    } else if (type === 'wisp') {
      // A trembling flame of cold light.
      var sh = Math.sin(t * 22) * 2;
      g.globalAlpha = alpha * 0.85;
      g.beginPath();
      g.moveTo(sh, -50 + bob);
      g.quadraticCurveTo(30, -20 + bob, 22 + sh, 10 + bob);
      g.quadraticCurveTo(0, 30 + bob, -22 - sh, 10 + bob);
      g.quadraticCurveTo(-30, -20 + bob, sh, -50 + bob);
      g.fill();
      g.globalAlpha = alpha;
      drawEyes(0, -6 + bob, 5);
    } else if (type === 'golem') {
      roundRect(-40, -56, 80, 90, 12); g.fill();
      g.strokeStyle = '#00000044'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(-20, -40); g.lineTo(-8, -20); g.lineTo(-18, 4); g.moveTo(22, -10); g.lineTo(10, 20); g.stroke();
      drawEyes(0, -32, 7);
    } else {
      // Lady Lull: tall cloak, pale mask, crown.
      g.beginPath(); g.moveTo(0, -60 + bob); g.lineTo(46, 34); g.lineTo(-46, 34); g.closePath(); g.fill();
      g.fillStyle = flash ? '#ffffff' : '#e9e4f5';
      g.beginPath(); g.ellipse(0, -62 + bob, 22, 26, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#ffe066';
      g.beginPath();
      g.moveTo(-18, -84 + bob); g.lineTo(-12, -100 + bob); g.lineTo(-4, -88 + bob); g.lineTo(0, -104 + bob);
      g.lineTo(4, -88 + bob); g.lineTo(12, -100 + bob); g.lineTo(18, -84 + bob); g.closePath(); g.fill();
      drawEyes(0, -64 + bob, 6);
    }
    g.restore();
  }

  function drawEyes(x, y, r) {
    var keep = g.fillStyle;
    g.fillStyle = '#ffffff';
    g.beginPath(); g.arc(x - r * 1.3, y, r, 0, Math.PI * 2); g.arc(x + r * 1.3, y, r, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#1b1426';
    g.beginPath(); g.arc(x - r * 1.5, y + 1, r * 0.5, 0, Math.PI * 2); g.arc(x + r * 1.1, y + 1, r * 0.5, 0, Math.PI * 2); g.fill();
    // A flat, quiet mouth: the Hush never sing.
    g.strokeStyle = '#1b1426'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(x - r, y + r * 2); g.lineTo(x + r, y + r * 2); g.stroke();
    g.fillStyle = keep;
  }

  function drawHighway(t, pulse) {
    var hw = HIGHWAY;
    g.fillStyle = '#120e1bcc';
    roundRect(hw.left, hw.top, hw.right - hw.left, hw.bottom - hw.top, 12); g.fill();

    // Beat lines scrolling toward the hit line.
    if (music.playing) {
      var spb = music.secondsPerBeat();
      var first = Math.ceil((t - 0.2 - music.origin) / spb);
      for (var k = first; ; k++) {
        var bt = music.origin + k * spb;
        var x = timeX(bt, t);
        if (x > hw.right) break;
        if (x < hw.left) continue;
        g.strokeStyle = k % 4 === 0 ? '#ffffff30' : '#ffffff14';
        g.lineWidth = k % 4 === 0 ? 2 : 1;
        g.beginPath(); g.moveTo(x, hw.top + 8); g.lineTo(x, hw.bottom - 8); g.stroke();
      }
    }

    ['L', 'R'].forEach(function (lane) {
      var y = LANE_Y[lane];
      g.strokeStyle = '#ffffff18'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(hw.left + 60, y); g.lineTo(hw.right - 10, y); g.stroke();
      var lit = game.padHeld[lane] || performance.now() - game.padLit[lane] < 110;
      g.fillStyle = lit ? LANE_COLOR[lane] + '88' : '#00000055';
      g.beginPath(); g.arc(HIT_X, y, 26 + pulse * 3, 0, Math.PI * 2); g.fill();
      g.strokeStyle = LANE_COLOR[lane]; g.lineWidth = 3;
      g.beginPath(); g.arc(HIT_X, y, 26 + pulse * 3, 0, Math.PI * 2); g.stroke();
      g.font = 'bold 22px Trebuchet MS, sans-serif';
      g.textAlign = 'center';
      g.fillStyle = LANE_COLOR[lane];
      g.fillText(LANE_KEY[lane], hw.left + 34, y + 8);
    });

    if (game.phrase) {
      // Draw later notes first so the next note is on top.
      game.phrase.notes.slice().reverse().forEach(function (n) {
        if (n.judged) return;
        var x = timeX(n.time, t);
        if (x > hw.right + 20) return;
        if (n.hold) {
          var x2 = Math.min(hw.right, timeX(n.endTime, t));
          if (n.holding) x = HIT_X;
          drawHoldBar(n, x, x2, LANE_Y[n.lane]);
        }
        if (x < hw.left) return;
        drawNote(n, x, LANE_Y[n.lane]);
        if (n.tag) drawTag(n.tag, x);
      });
    }
  }

  function drawHoldBar(n, x1, x2, y) {
    if (x2 <= x1) return;
    g.fillStyle = LANE_COLOR[n.lane] + (n.holding ? 'cc' : '66');
    roundRect(x1, y - 11, x2 - x1, 22, 11); g.fill();
    g.strokeStyle = n.kind === 'block' ? '#ff5c5c' : '#ffffffaa';
    g.lineWidth = 2;
    roundRect(x1, y - 11, x2 - x1, 22, 11); g.stroke();
    g.fillStyle = '#ffffff';
    g.beginPath(); g.arc(x2, y, 6, 0, Math.PI * 2); g.fill();
  }

  // The tell above an enemy's first note, e.g. "SLAM: hold it!".
  function drawTag(text, x) {
    g.font = 'bold 13px Trebuchet MS, sans-serif';
    var w = textWidth(text, 7);
    var tx = Math.max(HIGHWAY.left + 4, Math.min(x - w / 2 - 6, HIGHWAY.right - w - 16));
    g.fillStyle = '#ff5c5cdd';
    roundRect(tx, HIGHWAY.top + 2, w + 12, 18, 9); g.fill();
    g.fillStyle = '#ffffff';
    g.textAlign = 'left';
    g.fillText(text, tx + 6, HIGHWAY.top + 15);
  }

  function drawNote(n, x, y) {
    if (n.decoy) {
      // A fake: grey, dashed, crossed. Let it pass.
      g.fillStyle = '#6d6680';
      g.beginPath(); g.arc(x, y, 17, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#c9c3d8'; g.lineWidth = 3;
      if (g.setLineDash) g.setLineDash([5, 5]);
      g.beginPath(); g.arc(x, y, 21, 0, Math.PI * 2); g.stroke();
      if (g.setLineDash) g.setLineDash([]);
      g.beginPath(); g.moveTo(x - 7, y - 7); g.lineTo(x + 7, y + 7); g.moveTo(x + 7, y - 7); g.lineTo(x - 7, y + 7); g.stroke();
      return;
    }
    var color = LANE_COLOR[n.lane];
    g.fillStyle = color;
    g.beginPath(); g.arc(x, y, 19, 0, Math.PI * 2); g.fill();
    g.lineWidth = 4;
    if (n.kind === 'block') {
      g.strokeStyle = '#ff5c5c';
      g.beginPath(); g.arc(x, y, 21, 0, Math.PI * 2); g.stroke();
      // Initial of the hero this hit is aimed at.
      g.fillStyle = '#1b1426';
      g.font = 'bold 16px Trebuchet MS, sans-serif';
      g.textAlign = 'center';
      // A move that hits the whole band shows a star instead.
      var h = C.findHero(game.state, n.heroId);
      g.fillText(n.spread ? '*' : h ? h.name[0] : '!', x, y + 6);
      if (n.status) {
        // A miss here leaves something behind (stun, rattle or dust).
        g.strokeStyle = n.status.stun ? '#ffe066' : n.status.poison ? '#c7a6ff' : '#ffb347';
        g.lineWidth = 2;
        g.beginPath(); g.arc(x, y, 26, 0, Math.PI * 2); g.stroke();
      }
    } else if (n.kind === 'heal') {
      g.fillStyle = '#ffffff';
      g.fillRect(x - 3, y - 10, 6, 20); g.fillRect(x - 10, y - 3, 20, 6);
    } else if (n.kind === 'shield') {
      g.fillStyle = '#ffffff';
      g.beginPath(); g.moveTo(x, y - 11); g.lineTo(x + 9, y - 6); g.lineTo(x + 7, y + 5); g.lineTo(x, y + 11);
      g.lineTo(x - 7, y + 5); g.lineTo(x - 9, y - 6); g.closePath(); g.fill();
    } else {
      g.strokeStyle = '#ffffffaa';
      g.beginPath(); g.arc(x, y, 12, 0, Math.PI * 2); g.stroke();
    }
  }

  function drawFloaters(nowMs) {
    game.floaters = game.floaters.filter(function (f) { return nowMs - f.at < 900; });
    game.floaters.forEach(function (f) {
      var k = (nowMs - f.at) / 900;
      g.globalAlpha = 1 - k;
      g.font = 'bold 22px Trebuchet MS, sans-serif';
      g.textAlign = 'center';
      g.lineWidth = 4;
      g.strokeStyle = '#1b1426';
      g.strokeText(f.text, f.x, f.y - k * 40);
      g.fillStyle = f.color;
      g.fillText(f.text, f.x, f.y - k * 40);
    });
    g.globalAlpha = 1;
  }

  function drawJudgement(nowMs) {
    var j = game.judgement;
    if (!j || nowMs - j.at > 500) return;
    var k = (nowMs - j.at) / 500;
    g.globalAlpha = 1 - k;
    g.font = 'bold ' + Math.round(30 + (1 - k) * 8) + 'px Trebuchet MS, sans-serif';
    g.textAlign = 'left';
    g.fillStyle = GRADE_COLOR[j.grade];
    var text = j.text || GRADE_TEXT[j.grade];
    // Under the lanes, by the rings: above them it covered the band's health.
    var x = HIT_X - 32, y = HIGHWAY.bottom + 38;
    g.fillText(text, x, y);
    if (j.side) {
      var after = x + 10 + textWidth(text, 22);
      g.font = 'bold 17px Trebuchet MS, sans-serif';
      g.fillStyle = '#f3eefc';
      g.fillText(j.side, after, y);
    }
    g.globalAlpha = 1;
  }

  function drawBanner(nowMs) {
    var b = game.banner;
    if (!b || nowMs - b.at > 1800) return;
    var k = (nowMs - b.at) / 1800;
    g.globalAlpha = k < 0.8 ? 1 : (1 - k) * 5;
    g.fillStyle = '#120e1bcc';
    roundRect(W / 2 - 230, 150, 460, 70, 14); g.fill();
    g.textAlign = 'center';
    g.fillStyle = '#ffe066';
    g.font = 'bold 26px Trebuchet MS, sans-serif';
    g.fillText(b.title, W / 2, 182);
    g.fillStyle = '#e6dcff';
    g.font = '15px Trebuchet MS, sans-serif';
    g.fillText(b.sub, W / 2, 206);
    g.globalAlpha = 1;
  }

  // 3, 2, 1 over the highway before a paused phrase goes on.
  function drawCountdown(nowMs) {
    if (!game.countdown) return;
    var left = (game.countdown - nowMs) / RESUME_COUNT_MS;
    if (left <= 0) return;
    var n = Math.ceil(left);
    var cy = (HIGHWAY.top + HIGHWAY.bottom) / 2;
    g.fillStyle = '#120e1bcc';
    g.beginPath(); g.arc(W / 2, cy, 58, 0, Math.PI * 2); g.fill();
    g.textAlign = 'center';
    g.fillStyle = '#ffe066';
    g.font = 'bold ' + Math.round(56 + (left - n + 1) * 18) + 'px Trebuchet MS, sans-serif';
    g.fillText(n, W / 2, cy + 22);
    var holding = game.phrase && game.phrase.notes.some(function (x) { return x.holding && !game.padHeld[x.lane]; });
    if (!holding) return;
    g.font = 'bold 15px Trebuchet MS, sans-serif';
    g.fillText('Hold the long note\'s key again', W / 2, HIGHWAY.bottom + 24);
  }

  function roundRect(x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  // ---- Main loop -------------------------------------------------------------------------

  // The device took the sound away (a phone call, the computer slept) or the
  // browser won't start it: the clock stands still with it. Pause, so the
  // player can go on with a press.
  function watchSound() {
    var stopped = music.ctx && music.ctx.state !== 'running' && inBattle() && !game.paused;
    if (!stopped) game.stalledAt = null;
    else if (game.stalledAt === null) game.stalledAt = performance.now();
    else if (performance.now() - game.stalledAt > STALL_MS) { game.stalledAt = null; pause(); }
  }

  function frame() {
    watchSound();
    if (game.countdown && performance.now() >= game.countdown) unpause();
    if (!game.paused) {
      if (game.mode === 'phrase') updatePhrase();
      else if (game.mode === 'calibrate' && game.calib) updateCalibration(music.audibleTime());
      else if (game.mode === 'between' && game.next && performance.now() >= game.next.at) {
        var fn = game.next.fn;
        game.next = null;
        fn();
      }
    }
    padEls.forEach(function (el) {
      var lane = el.getAttribute('data-lane');
      el.classList.toggle('lit', game.padHeld[lane] || performance.now() - game.padLit[lane] < 110);
    });
    draw();
    requestAnimationFrame(frame);
  }

  // ---- Input -------------------------------------------------------------------------------

  var actions = {
    start: startGame,
    'continue': continueRun,
    select: function () { showSelect(false); },
    custom: function () { showSelect(true); },
    pick: function (el) { togglePick(el.getAttribute('data-id')); },
    foes: showFoes,
    addfoe: function (el) { addFoe(el.getAttribute('data-id')); },
    dropfoe: function (el) { dropFoe(parseInt(el.getAttribute('data-i'), 10)); },
    randomfoes: randomFoes,
    fight: startCustom,
    rematch: startCustom,
    calibrate: startCalibration,
    soundon: soundOnAndCalibrate,
    title: function () { game.paused = false; game.countdown = null; game.next = null; showTitle(); music.resume(); },
    resume: resume,
    nextwave: function () {
      C.nextWave(game.state);
      hideScreen();
      startWaveMusic();
      var w = C.currentWave(game.state);
      showBanner('Wave ' + (game.state.wave + 1), C.isLastWave(game.state) ? 'Lady Lull herself. At half health she changes the song'
        : w.rivals ? 'Rival players, won over by the Hush. They use their whole kit' : 'More of the Hush');
      enterChoose();
    },
    retry: retryWave,
    hero: function (el) { selectHero(el.getAttribute('data-id')); },
    skill: function (el) { useSkill(el.getAttribute('data-skill')); },
    allygo: confirmAlly,
    allycancel: cancelAlly,
    endturn: endTurn,
    tune: tuneOffset
  };

  function onActionClick(e) {
    var el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    var fn = actions[el.getAttribute('data-action')];
    if (fn) fn(el);
  }

  screenEl.addEventListener('click', onActionClick);
  menuEl.addEventListener('click', onActionClick);

  screenEl.addEventListener('mouseover', function (e) {
    var el = e.target.closest && e.target.closest('[data-id]');
    if (el) focusCard(el.getAttribute('data-id'));
  });

  screenEl.addEventListener('input', function (e) {
    if (e.target.id === 'offset') {
      settings.offsetMs = parseInt(e.target.value, 10);
      document.getElementById('offset-val').textContent = offsetLabel();
    } else if (e.target.id === 'music-vol' || e.target.id === 'sfx-vol') {
      var key = e.target.id === 'music-vol' ? 'musicVolume' : 'sfxVolume';
      settings[key] = parseFloat(e.target.value);
      applyAudio();
      document.getElementById(e.target.id + '-val').textContent = Math.round(settings[key] * 100) + '%';
    }
    saveSettings();
  });

  hintsBtn.addEventListener('click', function () { setHints(hintsEl.classList.contains('hidden')); });
  screenEl.addEventListener('change', function (e) {
    if (e.target.id === 'muted') setMuted(e.target.checked);
  });
  if (muteBtn) muteBtn.addEventListener('click', function () { setMuted(!settings.muted); });

  padEls.forEach(function (el) {
    el.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      if (el.setPointerCapture) el.setPointerCapture(e.pointerId);
      onPress(el.getAttribute('data-lane'), e.timeStamp, 'finger' + e.pointerId);
    });
    // A long press is a long note, not a menu.
    el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    ['pointerup', 'pointercancel'].forEach(function (type) {
      el.addEventListener(type, function (e) { onRelease(el.getAttribute('data-lane'), e.timeStamp, 'finger' + e.pointerId); });
    });
  });

  // Click an enemy to target it, or a hero to pick them.
  canvas.addEventListener('pointerdown', function (e) {
    if (game.mode !== 'choose' || game.paused) return;
    var r = canvas.getBoundingClientRect();
    var x = (e.clientX - r.left) * W / r.width;
    var y = (e.clientY - r.top) * H / r.height;
    var hit = null;
    C.livingEnemies(game.state).forEach(function (en) {
      var p = enemyPos(en.uid);
      if (Math.abs(x - p.x) < 55 && y > p.y - 110 && y < p.y + 80) hit = en.uid;
    });
    if (hit && !game.allyPick) { game.targetUid = hit; renderMenu(); return; }
    game.state.heroes.forEach(function (h) {
      var p = heroPos(h.id);
      if (Math.abs(x - p.x) < 50 && y > p.y - 80 && y < p.y + 80) {
        if (game.allyPick) pickAlly(h.id);
        else selectHero(h.id);
      }
    });
  });

  // The key pressed, as the game names it. On keyboards that send something
  // else there (Cyrillic or Greek letters, a digit row that needs Shift, an
  // input method switched on) it goes by the key's place instead.
  function keyName(e) {
    var k = (e.key || '').toLowerCase();
    if (/^[a-z0-9=-]$/.test(k)) return k;
    var place = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(e.code || '');
    if (place) return (place[1] || place[2]).toLowerCase();
    return e.code === 'Minus' ? '-' : e.code === 'Equal' ? '=' : k;
  }

  window.addEventListener('keydown', function (e) {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    var k = keyName(e);
    if (KEY_LANES[k]) { e.preventDefault(); onPress(KEY_LANES[k], e.timeStamp, 'key' + k); return; }
    if (k === 'h') { setHints(hintsEl.classList.contains('hidden')); return; }
    if (k === 'm') { setMuted(!settings.muted); return; }
    if (k === 'escape' && game.allyPick && game.mode === 'choose' && !game.paused) { cancelAlly(); return; }
    if (k === 'escape' || k === 'p') { if (game.paused && !game.countdown) resume(); else pause(); return; }
    if (k === 'enter' && !screenEl.classList.contains('hidden')) {
      // A button reached with Tab takes Enter itself.
      var on = document.activeElement;
      if (on && on.closest && on.closest('#screen button')) return;
      var primary = screenEl.querySelector('button.primary');
      if (primary) { e.preventDefault(); primary.click(); }
      return;
    }
    if (game.mode === 'foes') {
      var fi = C.ENEMY_ORDER.map(foeKey).map(function (x) { return x.toLowerCase(); }).indexOf(k);
      if (fi >= 0) addFoe(C.ENEMY_ORDER[fi]);
      else if (k === 'backspace' || k === 'delete') { e.preventDefault(); dropFoe(game.foes.length - 1); }
      else if (k === 'r') randomFoes();
      return;
    }
    if (game.mode === 'select' && PICK_KEYS.indexOf(k) >= 0) {
      var id = C.ROSTER[PICK_KEYS.indexOf(k)];
      if (id) togglePick(id);
      return;
    }
    if (game.mode !== 'choose' || game.paused) return;
    if (game.allyPick) {
      if (k === 'arrowleft' || k === 'arrowup') { e.preventDefault(); cycleAlly(-1); }
      else if (k === 'arrowright' || k === 'arrowdown') { e.preventDefault(); cycleAlly(1); }
      else if (k === 'enter' || k === ' ') { e.preventDefault(); confirmAlly(); }
      else if (SKILL_KEY[k]) useSkill(SKILL_KEY[k]);
      else if (/^[1-3]$/.test(k)) {
        var mate = game.state.heroes[parseInt(k, 10) - 1];
        if (mate) pickAlly(mate.id);
      }
      return;
    }
    if (k === '1' || k === '2' || k === '3') {
      var h = game.state.heroes[parseInt(k, 10) - 1];
      if (h) selectHero(h.id);
    }
    else if (SKILL_KEY[k]) useSkill(SKILL_KEY[k]);
    else if (k === 'arrowleft') { e.preventDefault(); cycleTarget(-1); }
    else if (k === 'arrowright') { e.preventDefault(); cycleTarget(1); }
    else if (k === 'x') endTurn();
  });

  window.addEventListener('keyup', function (e) {
    var k = keyName(e);
    if (KEY_LANES[k]) onRelease(KEY_LANES[k], e.timeStamp, 'key' + k);
  });

  // Another window took over: the keys go there now, so don't let notes run
  // past, and forget keys that were down (their keyup never arrives).
  window.addEventListener('blur', function () {
    if (game.mode === 'phrase') pause();
    ['L', 'R'].forEach(function (lane) {
      game.heldBy[lane] = {};
      if (game.padHeld[lane]) onRelease(lane, performance.now());
    });
  });

  // Out of sight: a battle pauses, and any other screen's music waits.
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { if (inBattle()) pause(); else music.suspend(); }
    else if (!game.paused) music.resume();
  });

  // ---- Boot ---------------------------------------------------------------------------------

  window.addEventListener('resize', fitCanvas);
  fitCanvas();
  setHints(settings.hints);
  showTitle();
  requestAnimationFrame(frame);

  // Exposed for the smoke test and for poking around in the console.
  window.PulseParade = { game: game, music: music, settings: settings, actions: actions, onPress: onPress, onRelease: onRelease, setMuted: setMuted,
    chartTime: chartTime, timeX: timeX, HIT_X: HIT_X, cuesFor: cuesFor, focusCard: focusCard };
})();
