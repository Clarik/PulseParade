'use strict';
// Plays the whole game headless: a fake page, a fake audio clock, and
// presses timed exactly (or badly) on the notes. Catches flow bugs that
// unit tests miss, without needing a browser.
var test = require('node:test');
var assert = require('node:assert/strict');
var boot = require('./harness.js').boot;

test('title screen shows on load with hints visible on first run', function () {
  var h = boot();
  assert.equal(h.game.mode, 'title');
  assert.ok(h.els.screen.innerHTML.indexOf('PULSE PARADE') >= 0);
  assert.equal(h.els.hints.classList.contains('hidden'), false);
  h.key('h');
  assert.equal(h.els.hints.classList.contains('hidden'), true);
  assert.ok(JSON.parse(h.store['pulseParade.settings.v1']).hints === false);
});

test('M mutes and unmutes anywhere; music and effects volumes are separate and saved', function () {
  var h = boot();
  var m = h.api.music;
  h.api.actions.start(); // the audio context starts on the first press
  assert.equal(m.master.gain.value, 1);
  h.key('m');
  assert.equal(m.master.gain.value, 0);
  assert.equal(JSON.parse(h.store['pulseParade.settings.v1']).muted, true);
  assert.ok(h.els['mute-btn'].title.indexOf('off') >= 0);
  h.key('x'); // still muted in battle; M works there too
  h.key('m');
  assert.equal(m.master.gain.value, 1);
  h.api.settings.musicVolume = 0.5;
  h.api.settings.sfxVolume = 0;
  h.api.setMuted(false);
  assert.ok(Math.abs(m.musicBus.gain.value - 0.45 * 0.5) < 1e-9);
  assert.equal(m.sfxBus.gain.value, 0);
  var saved = JSON.parse(h.store['pulseParade.settings.v1']);
  assert.equal(saved.musicVolume, 0.5);
  assert.equal(saved.sfxVolume, 0);
  // Title and pause screens both have the controls.
  var h2 = boot({ 'pulseParade.settings.v1': JSON.stringify({ volume: 0.3, muted: true }) });
  assert.ok(h2.els.screen.innerHTML.indexOf('id="music-vol"') >= 0 && h2.els.screen.innerHTML.indexOf('id="muted" type="checkbox" checked') >= 0);
  assert.equal(h2.api.settings.musicVolume, 0.3); // an older single volume carries over
  assert.equal(h2.api.settings.sfxVolume, 0.3);
  h2.api.actions.start();
  h2.key('escape');
  assert.ok(h2.els.screen.innerHTML.indexOf('id="sfx-vol"') >= 0);
});

test('perfect play wins all six waves', function () {
  var h = boot();
  h.api.actions.start();
  h.sandbox.__frame();
  assert.equal(h.game.mode, 'choose');
  var phrases = 0;
  var waves = 0;
  for (var guard = 0; guard < 200 && h.game.mode !== 'victory'; guard++) {
    if (h.game.mode === 'choose') {
      // Use the ultimate when there are Sparks for it, else the basic.
      h.key(h.game.state.sparks >= 4 ? 'r' : 'q');
      assert.equal(h.game.mode, 'phrase', 'skill should start a phrase');
    }
    if (h.game.mode === 'phrase') {
      var notes = h.playPhrase(0);
      notes.forEach(function (n) { assert.equal(n.grade, 'perfect'); });
      phrases++;
    } else if (h.game.mode === 'waveclear') {
      waves++;
      h.api.actions.nextwave();
    } else if (h.game.mode === 'between') {
      h.wait(0.1);
    } else if (h.game.mode === 'defeat') {
      assert.fail('lost with perfect play');
    }
  }
  assert.equal(h.game.mode, 'victory');
  assert.equal(waves, h.sandbox.Combat.WAVES.length - 1);
  assert.ok(phrases > 5);
  assert.equal(h.game.state.stats.miss, 0);
  assert.ok(h.els.screen.innerHTML.indexOf('THE MUSIC IS BACK') >= 0);
});

test('never pressing anything loses, and retry restores the band', function () {
  var h = boot();
  h.api.actions.start();
  h.sandbox.__frame();
  for (var guard = 0; guard < 300 && h.game.mode !== 'defeat'; guard++) {
    if (h.game.mode === 'choose') h.key('q');
    if (h.game.mode === 'phrase') h.playPhrase(null);
    else if (h.game.mode === 'between') h.wait(0.1);
  }
  assert.equal(h.game.mode, 'defeat');
  assert.ok(h.game.state.stats.miss > 0);
  assert.equal(h.game.state.stats.perfect, 0);
  h.api.actions.retry();
  assert.equal(h.game.mode, 'choose');
  h.game.state.heroes.forEach(function (x) { assert.equal(x.hp, x.maxHp); });
});

test('late presses grade lower, and the offset setting corrects them', function () {
  var h = boot();
  h.api.actions.start();
  h.sandbox.__frame();
  h.key('q');
  var notes = h.playPhrase(0.05); // 50 ms late
  notes.forEach(function (n) { assert.equal(n.grade, 'great'); });
  h.api.settings.offsetMs = 50;
  if (h.game.mode !== 'choose') h.wait(0.5);
  h.key('q');
  notes = h.playPhrase(0.05);
  notes.forEach(function (n) { assert.equal(n.grade, 'perfect'); });
});

test('with an offset, a note is drawn on the hit line at the moment it is judged on time', function () {
  var h = boot();
  h.api.settings.offsetMs = 90;
  h.api.actions.start();
  h.sandbox.__frame();
  h.key('q');
  var note = h.game.phrase.notes[0];
  // Move to the moment a press counts as dead on: 90 ms after the note's time.
  h.advanceTo(note.time + 0.09);
  assert.ok(Math.abs(h.api.chartTime() - note.time) < 1e-6);
  assert.ok(Math.abs(h.api.timeX(note.time, h.api.chartTime()) - h.api.HIT_X) < 1e-6, 'note should sit on the hit line');
  h.press(note.lane);
  assert.equal(note.grade, 'perfect');
});

test('every note of every move is a note of the song\'s melody, at its exact time, and nothing else is queued', function () {
  var C = require('../js/combat.js');
  var KEYS = { basic: 'q', skill1: 'w', skill2: 'e', ult: 'r' };
  C.ROSTER.forEach(function (id) {
    C.SKILL_KEYS.forEach(function (key) {
      var h = boot();
      h.game.pick = [id].concat(C.ROSTER.filter(function (x) { return x !== id; }).slice(0, 2));
      h.api.actions.start();
      h.game.state.sparks = 6;
      h.ctx().sounds.length = 0;
      h.key(KEYS[key]);
      if (h.game.mode === 'choose') h.key(KEYS[key]); // confirm the bandmate
      var m = h.api.music, notes = h.game.phrase.notes;
      var tune = h.ctx().sounds.filter(function (x) {
        for (var n = x.node; n; n = n.to) if (n === m.chartBus) return true;
        return false;
      }).map(function (x) { return x.time; });
      notes.forEach(function (n) {
        assert.ok(tune.some(function (t) { return Math.abs(t - n.time) < 1e-9; }), id + ' ' + key + ': silent note at ' + n.time);
      });
      tune.forEach(function (t) {
        assert.ok(notes.some(function (n) { return Math.abs(t - n.time) < 1e-9; }), id + ' ' + key + ': a sound with no note at ' + t);
      });
    });
  });
});

test('the song keeps its drums and bass going under a move and under the foes\' turn', function () {
  var h = boot();
  h.api.actions.start();
  var m = h.api.music, kicks = [], bass = [];
  var kick = m.kick, low = m.bass;
  m.kick = function (t) { kicks.push(t); kick.apply(m, arguments); };
  m.bass = function (hz, t) { bass.push(t); low.apply(m, arguments); };
  function steady(p) {
    var bar = 4 * m.secondsPerBeat();
    var first = Math.min.apply(null, p.notes.map(function (n) { return n.time; }));
    for (var t = first - bar / 2; t < p.end - 1e-6; t += bar / 2) {
      [kicks, bass].forEach(function (list) {
        assert.ok(list.some(function (x) { return Math.abs(x - t) < 1e-6; }), 'the beat drops out at ' + (t - first));
      });
    }
  }
  var seen = {};
  for (var turn = 0; turn < 12 && !(seen.attack && seen.enemy); turn++) {
    if (h.game.mode === 'choose') h.key('q');
    var p = h.game.phrase;
    if (!p) { m.schedule(); h.wait(0.05); continue; }
    while (h.ctx().currentTime < p.end) { m.schedule(); h.wait(0.05); } // the page runs as usual, no key pressed
    steady(p);
    seen[p.kind === 'enemy' ? 'enemy' : 'attack'] = true;
    for (var i = 0; i < 60 && (h.game.phrase === p || h.game.mode === 'between'); i++) { m.schedule(); h.wait(0.05); }
  }
  assert.ok(seen.attack && seen.enemy);
});

test('an outline closes in on the performer and fits exactly at each note', function () {
  var h = boot();
  h.api.actions.start();
  h.sandbox.__frame();
  h.key('q'); // Kettle's Thump
  var notes = h.game.phrase.notes, who = notes[0].actor, spb = h.api.music.secondsPerBeat();
  assert.equal(h.api.cuesFor(who, notes[0].time - 2 * spb).length, 0); // not yet
  notes.forEach(function (n) {
    var before = h.api.cuesFor(who, n.time - 0.5 * spb).filter(function (c) { return c.scale > 1; });
    assert.ok(before.length > 0);
    var at = h.api.cuesFor(who, n.time).filter(function (c) { return c.lane === n.lane && Math.abs(c.scale - 1) < 1e-9; });
    assert.ok(at.length >= 1, 'fits at ' + n.time);
    assert.equal(at[0].alpha, 1);
  });
  // The one for the first note only ever shrinks.
  var last = 9;
  for (var k = 15; k >= 0; k--) {
    var c = h.api.cuesFor(who, notes[0].time - k / 10 * spb)[0];
    if (!c) continue;
    assert.ok(c.scale < last && c.scale >= 1);
    last = c.scale;
  }
  // Gone once the note is played, and nobody else has one.
  h.advanceTo(notes[0].time);
  h.press(notes[0].lane);
  assert.ok(notes[0].judged);
  assert.equal(h.api.cuesFor(who, notes[0].time).filter(function (c) { return c.scale === 1; }).length, 0);
  h.game.state.heroes.concat(h.game.state.enemies).forEach(function (x) {
    if (x.id !== who) assert.equal(h.api.cuesFor(x.uid || x.id, notes[1].time).length, 0);
  });
});

test('an attacking foe has the outline too, but never for a fake', function () {
  var h = boot();
  h.api.actions.start();
  h.sandbox.__frame();
  h.game.state.enemies = [{ uid: 'lull0', type: 'lull', name: 'Lady Lull', hp: 500, maxHp: 500, element: 'boom' }];
  h.key('x');
  var fakes = 0;
  h.game.phrase.notes.forEach(function (n) {
    var fits = h.api.cuesFor('lull0', n.time).some(function (c) { return c.lane === n.lane && Math.abs(c.scale - 1) < 1e-9; });
    if (n.decoy) fakes++;
    // Notes already past stay fitted until they are judged, so look at this lane from this note on.
    if (!n.decoy) assert.ok(fits, 'note at ' + n.time);
  });
  assert.equal(fakes, 2);
  var real = h.game.phrase.notes.filter(function (n) { return !n.decoy; });
  assert.equal(h.api.cuesFor('lull0', real[real.length - 1].time).length, real.length);
});

test('fakes are beats the song leaves out', function () {
  var h = boot();
  h.api.actions.start();
  h.sandbox.__frame();
  var ctx = h.ctx();
  ctx.started.length = 0;
  // Lady Lull's Feint has fakes in it.
  h.game.state.enemies = [{ uid: 'lull0', type: 'lull', name: 'Lady Lull', hp: 500, maxHp: 500, element: 'boom' }];
  h.key('x');
  var notes = h.game.phrase.notes;
  assert.ok(notes.some(function (n) { return n.decoy; }));
  notes.forEach(function (n) {
    var found = ctx.started.some(function (t) { return Math.abs(t - n.time) < 1e-9; });
    assert.equal(found, !n.decoy, (n.decoy ? 'fake' : 'note') + ' at ' + n.time);
  });
  // A press on a note adds no second drum; a stray press still makes one.
  var note = notes.filter(function (n) { return !n.decoy; })[0];
  h.advanceTo(note.time);
  ctx.started.length = 0;
  h.press(note.lane);
  assert.ok(note.judged || note.holding);
  assert.equal(ctx.started.indexOf(ctx.currentTime), -1);
});

test('a skill starts on a bar line of the song, counted in, and lifts the song by its slot', function () {
  var h = boot();
  h.api.actions.start();
  h.sandbox.__frame();
  var music = h.api.music, ticks = [];
  music.tick = function (t) { ticks.push(t); };
  h.key('w'); // Kettle's Rumble
  var notes = h.game.phrase.notes;
  var part = music.parts[music.parts.length - 1];
  assert.equal(part.slot, 'skill1');
  var stepLen = music.secondsPerBeat() / 4;
  assert.ok(Math.abs(music.origin + part.step0 * stepLen - notes[0].time) < 1e-6);
  assert.equal(part.step0 % 16, 0);
  assert.ok(music.origin + (part.step0 + part.steps) * stepLen > notes[notes.length - 1].time);
  // Two to four ticks, on the beats right before it.
  assert.ok(ticks.length >= 2 && ticks.length <= 4);
  ticks.forEach(function (t, i) { assert.ok(Math.abs(notes[0].time - (ticks.length - i) * 4 * stepLen - t) < 1e-6); });
});

test('only wrong presses make a sound: not hits, notes gone by, or calibration taps', function () {
  var h = boot();
  h.api.actions.start();
  h.key('q');
  var ctx = h.ctx(), notes = h.game.phrase.notes;
  h.advanceTo(notes[0].time);
  ctx.started.length = 0;
  h.press(notes[0].lane);
  h.release(notes[0].lane);
  assert.equal(notes[0].grade, 'perfect');
  h.advanceTo(notes[1].time + 0.2); // let the second go by
  assert.equal(notes[1].grade, 'miss');
  assert.equal(ctx.started.length, 0);
  h.api.actions.title();
  h.api.actions.calibrate();
  ctx.started.length = 0;
  h.press('L');
  assert.equal(h.game.calib.taps.length, 1);
  assert.equal(ctx.started.length, 0);
});

test('pressing a fake thuds at once', function () {
  var h = boot();
  h.api.actions.start();
  h.game.state.enemies = [{ uid: 'lull0', type: 'lull', name: 'Lady Lull', hp: 500, maxHp: 500, element: 'boom' }];
  h.key('x');
  var fake = h.game.phrase.notes.filter(function (n) { return n.decoy; })[0];
  h.advanceTo(fake.time);
  h.ctx().started.length = 0;
  h.press(fake.lane);
  assert.equal(h.ctx().started.length, 1);
});

test('a stray press outside any note makes a tap right away', function () {
  var h = boot();
  h.api.actions.start();
  h.sandbox.__frame();
  var ctx = h.ctx();
  ctx.started.length = 0;
  h.press('L');
  assert.ok(ctx.started.indexOf(ctx.currentTime) >= 0);
});

test('end turn starts the enemy phrase, blocks come back to the player', function () {
  var h = boot();
  h.api.actions.start();
  h.sandbox.__frame();
  h.key('x');
  assert.equal(h.game.mode, 'phrase');
  assert.equal(h.game.phrase.kind, 'enemy');
  var hpBefore = h.game.state.heroes.reduce(function (s, x) { return s + x.hp; }, 0);
  h.playPhrase(0);
  var hpAfter = h.game.state.heroes.reduce(function (s, x) { return s + x.hp; }, 0);
  assert.equal(hpAfter, hpBefore); // perfect blocks take nothing
  assert.equal(h.game.mode, 'choose');
  assert.equal(h.game.state.heroes.every(function (x) { return !x.acted; }), true);
});

test('menu keys pick heroes and targets; skills need Sparks', function () {
  var h = boot();
  h.api.actions.start();
  h.sandbox.__frame();
  h.key('2');
  assert.equal(h.game.heroId, 'reed');
  var first = h.game.targetUid;
  h.key('arrowright');
  assert.notEqual(h.game.targetUid, first);
  assert.ok(h.els.menu.innerHTML.indexOf('W &middot; Piercing Whistle') >= 0);
  assert.ok(h.els.menu.innerHTML.indexOf('R &middot; Hurricane Reel') >= 0);
  h.key('r'); // ult needs 4, the band starts with 2
  assert.equal(h.game.mode, 'choose');
  assert.equal(h.game.banner.title, 'Not enough Sparks');
  h.key('e'); // Skill 2 costs 2
  assert.equal(h.game.mode, 'phrase');
  assert.equal(h.game.state.sparks, 0);
});

test('pause freezes the music clock and resume continues', function () {
  var h = boot();
  h.api.actions.start();
  h.sandbox.__frame();
  h.key('q');
  h.key('escape');
  assert.equal(h.game.paused, true);
  assert.equal(h.ctx().state, 'suspended');
  var t = h.api.music.audibleTime();
  h.sandbox.__frame();
  assert.equal(h.api.music.audibleTime(), t);
  h.key('escape');
  h.tick(2); // the 3, 2, 1 before a phrase goes on
  assert.equal(h.game.paused, false);
  assert.equal(h.game.mode, 'phrase');
});

test('the canvas gets more pixels on a high-density screen, up to 2x', function () {
  var h = boot();
  assert.equal(h.els.stage.width, 960);
  h.sandbox.devicePixelRatio = 1.5;
  h.sandbox.on_resize();
  assert.equal(h.els.stage.width, 1440);
  assert.equal(h.els.stage.height, 900);
  h.sandbox.devicePixelRatio = 3;
  h.sandbox.on_resize();
  assert.equal(h.els.stage.width, 1920);
});

test('small windows: the menu swaps with the pads, screens cover the page, calibration keeps the pads', function () {
  var h = boot();
  var app = h.els.app.classList;
  assert.equal(app.contains('screen-open'), true);
  h.api.actions.start();
  assert.equal(app.contains('screen-open'), false);
  assert.equal(app.contains('choosing'), true);
  h.key('q');
  assert.equal(app.contains('choosing'), false);
  h.api.actions.title();
  h.api.actions.calibrate();
  assert.equal(app.contains('pads-live'), true);
  h.api.actions.title();
  assert.equal(app.contains('pads-live'), false);
});

test('opponent cards name each attack once', function () {
  var h = boot();
  h.api.actions.custom();
  h.api.actions.foes();
  assert.ok(h.els.screen.innerHTML.indexOf('Long Bow, two holds') >= 0);
  assert.equal(h.els.screen.innerHTML.indexOf('LONG BOW'), -1);
});

test('a paused phrase counts down before it goes on; Esc in the count pauses again', function () {
  var h = boot();
  h.api.actions.start();
  h.key('q');
  h.key('escape');
  var t = h.api.music.audibleTime();
  h.key('escape');
  assert.ok(h.game.countdown);
  h.tick(1.5);
  assert.equal(h.game.paused, true);
  assert.equal(h.api.music.audibleTime(), t); // no note has moved
  h.key('escape');
  assert.equal(h.game.countdown, null);
  assert.ok(h.els.screen.innerHTML.indexOf('Paused') >= 0);
  h.tick(5);
  assert.equal(h.game.paused, true);
  h.key('escape');
  h.tick(2);
  assert.equal(h.game.paused, false);
  assert.equal(h.ctx().state, 'running');
});

test('pausing while you choose a move goes straight back', function () {
  var h = boot();
  h.api.actions.start();
  h.key('escape');
  h.key('escape');
  assert.equal(h.game.paused, false);
  assert.equal(h.game.countdown, null);
});

// Presses Brio's first long note, holds it 0.1 s, then pauses.
function pausedHold() {
  var h = boot();
  h.game.pick = ['brio', 'reed', 'chime'];
  h.api.actions.start();
  h.key('q');
  var n = h.game.phrase.notes[0];
  h.advanceTo(n.time);
  h.press('L');
  h.advanceTo(n.time + 0.1);
  h.key('escape');
  return { h: h, note: n };
}

test('letting go of a long note while paused is a miss, not a free Perfect', function () {
  var p = pausedHold();
  p.h.release('L');
  p.h.key('escape');
  p.h.tick(2);
  assert.equal(p.note.grade, 'miss');
});

test('a long note goes on after a pause if its key is down again by the end of the count', function () {
  var p = pausedHold();
  p.h.release('L');
  p.h.key('escape');
  p.h.tick(1);
  p.h.press('L');
  p.h.tick(1);
  assert.equal(p.note.judged, false);
  p.h.advanceTo(p.note.endTime + 0.02);
  assert.equal(p.note.grade, 'perfect');
});

test('the wait between phrases stands still while paused', function () {
  var h = boot();
  h.api.actions.start();
  var ran = false;
  h.game.mode = 'between';
  h.game.next = { at: h.sandbox.performance.now() + 300, fn: function () { ran = true; h.game.mode = 'choose'; } };
  h.key('escape');
  h.tick(10);
  h.key('escape');
  h.sandbox.__frame();
  assert.equal(ran, false);
  h.tick(0.4);
  assert.equal(ran, true);
});

test('leaving in the middle of a phrase drops the notes still queued', function () {
  var h = boot();
  h.api.actions.start();
  h.key('e');
  var bus = h.api.music.chartBus;
  assert.equal(bus.to, h.api.music.musicBus);
  h.key('escape');
  h.api.actions.title();
  assert.equal(h.game.mode, 'title');
  assert.equal(bus.to, null);
  assert.equal(h.api.music.chartBus.to, h.api.music.musicBus); // the next fight is heard
});

test('losing the window in a phrase pauses and forgets held keys', function () {
  var h = boot();
  h.api.actions.start();
  h.key('q');
  h.press('L');
  h.sandbox.on_blur();
  assert.equal(h.game.paused, true);
  assert.equal(h.game.padHeld.L, false);
});

test('calibration measures how late taps land and saves the offset', function () {
  var h = boot();
  h.api.actions.calibrate();
  assert.equal(h.game.mode, 'calibrate');
  var clicks = h.game.calib.clicks.slice();
  clicks.forEach(function (c) { h.advanceTo(c + 0.03); h.press('L'); });
  h.wait(1.5);
  assert.equal(h.game.mode, 'title');
  assert.equal(h.api.settings.offsetMs, 30);
  assert.equal(JSON.parse(h.store['pulseParade.settings.v1']).offsetMs, 30);
  assert.ok(h.els.screen.innerHTML.indexOf('30 ms late') >= 0);
});

test('calibration with no taps asks to try again', function () {
  var h = boot();
  h.api.actions.calibrate();
  h.wait(9);
  assert.ok(h.els.screen.innerHTML.indexOf('Try again') >= 0);
  assert.equal(h.api.settings.offsetMs, 0);
});

test('title leads to hero select; pick three and march', function () {
  var h = boot();
  assert.ok(h.els.screen.innerHTML.indexOf('data-action="select"') >= 0);
  h.api.actions.select();
  assert.equal(h.game.mode, 'select');
  assert.equal(h.game.pick.length, 3); // last party (default) is pre-picked
  ['1', '2', '3'].forEach(function (k) { h.key(k); }); // untick all three
  assert.equal(h.game.pick.length, 0);
  assert.ok(h.els.screen.innerHTML.indexOf('data-action="start" disabled') >= 0);
  ['4', '5', '6', '1'].forEach(function (k) { h.key(k); }); // the 4th pick is ignored
  assert.deepEqual(Array.from(h.game.pick), ['brio', 'tamba', 'mira']);
  h.api.actions.start();
  assert.equal(h.game.mode, 'choose');
  assert.deepEqual(Array.from(h.game.state.heroes, function (x) { return x.id; }), ['brio', 'tamba', 'mira']);
  assert.deepEqual(JSON.parse(h.store['pulseParade.settings.v1']).party, ['brio', 'tamba', 'mira']);
  h.key('3');
  assert.equal(h.game.heroId, 'mira');
});

test('band select cards are short; the moves of the card you point at show below', function () {
  var h = boot();
  h.api.actions.select();
  var C = h.sandbox.Combat;
  var html = h.els.screen.innerHTML;
  var cards = html.split('class="hero-card').slice(1).map(function (c) { return c.split('</button>')[0]; });
  assert.equal(cards.length, 12);
  cards.forEach(function (c) {
    var text = c.replace(/<[^>]*>/g, ' ').replace(/^[^>]*>/, '').replace(/\s+/g, ' ').trim();
    assert.ok(text.split(' ').length <= 8, 'card too long: ' + text);
  });
  C.ROSTER.forEach(function (id, i) {
    var sk = C.HEROES[id].skills;
    assert.ok(cards[i].indexOf(sk.skill1.name) < 0 && cards[i].indexOf(sk.ult.name) < 0, id + ' card lists moves');
  });
  C.ROSTER.forEach(function (id) { assert.ok(C.HEROES[id].tag.split(' ').length <= 3, id); });
  h.api.focusCard('mira');
  html = h.els.screen.innerHTML;
  var detail = html.split('class="detail">')[1];
  ['basic', 'skill1', 'skill2', 'ult'].forEach(function (k) {
    assert.ok(detail.indexOf(C.HEROES.mira.skills[k].name) >= 0, k);
  });
  h.key('9'); // picking a card shows its moves too
  assert.ok(h.els.screen.innerHTML.split('class="detail">')[1].indexOf('Mumblemoth') >= 0);
});

test('the band select shows all 12 characters; keys 0, - and = pick the last three', function () {
  var h = boot();
  h.api.actions.select();
  var html = h.els.screen.innerHTML;
  assert.equal(html.split('class="hero-card').length - 1, 12);
  ['Mumblemoth', 'Static Slug', 'Tremble Wisp', 'Mute Golem'].forEach(function (n) { assert.ok(html.indexOf(n) >= 0, n); });
  ['1', '2', '3'].forEach(function (k) { h.key(k); });
  ['0', '-', '='].forEach(function (k) { h.key(k); });
  assert.deepEqual(Array.from(h.game.pick), ['slug', 'wisp', 'golem']);
  h.api.actions.start();
  assert.equal(h.game.mode, 'choose');
  h.wait(0.5); // draws creatures on the band's side
  assert.deepEqual(Array.from(h.game.state.heroes, function (x) { return x.id; }), ['slug', 'wisp', 'golem']);
});

test('perfect play with the new band (holds, shields, stuns) wins', function () {
  var h = boot();
  h.api.actions.select();
  ['1', '2', '3', '4', '5', '6'].forEach(function (k) { h.key(k); });
  assert.deepEqual(Array.from(h.game.pick), ['brio', 'tamba', 'mira']);
  h.api.actions.start();
  var sawStun = false, sawShield = false, sawHold = false, sawDecoy = false;
  for (var guard = 0; guard < 300 && h.game.mode !== 'victory'; guard++) {
    if (h.game.mode === 'choose') {
      h.key(h.game.state.sparks >= 2 ? 'e' : 'q');
      if (h.game.mode !== 'phrase') h.key('q');
    }
    if (h.game.mode === 'phrase') {
      h.game.phrase.notes.forEach(function (n) {
        if (n.hold) sawHold = true;
        if (n.decoy) sawDecoy = true;
        if (n.kind === 'shield') sawShield = true;
      });
      var notes = h.playPhrase(0);
      notes.forEach(function (n) { assert.equal(n.grade, 'perfect'); });
      if (h.game.state.enemies.some(function (e) { return e.stunned; }) ||
        h.game.floaters.some(function (f) { return f.text === 'STUNNED!'; }) ||
        (h.game.banner && /stunned/.test(h.game.banner.title + h.game.banner.sub))) sawStun = true;
    } else if (h.game.mode === 'waveclear') h.api.actions.nextwave();
    else if (h.game.mode === 'between') h.wait(0.1);
    else if (h.game.mode === 'defeat') assert.fail('lost with perfect play');
  }
  assert.equal(h.game.mode, 'victory');
  assert.ok(sawHold && sawShield && sawStun && sawDecoy, [sawHold, sawShield, sawStun, sawDecoy].join());
});

test('letting go of a hold early is a miss', function () {
  var h = boot();
  h.api.actions.start();
  h.key('x'); // wave 1 enemy turn has no holds; jump to a golem wave instead
  h.playPhrase(0);
  var C = h.sandbox.Combat;
  C.startWave(h.game.state, 3); // golem slams first
  h.game.state.foeSparks = 0; // with no Sparks it plays its Q
  h.key('x');
  var hold = h.game.phrase.notes.filter(function (n) { return n.hold; })[0];
  assert.ok(hold, 'golem phrase has a hold');
  h.advanceTo(hold.time);
  h.press(hold.lane);
  assert.equal(hold.holding, true);
  h.advanceTo(hold.time + 0.3);
  h.release(hold.lane);
  assert.equal(hold.grade, 'miss');
  assert.equal(h.game.judgement.text, 'LET GO TOO EARLY');
});

test('pressing a fake note hurts; leaving it dodges', function () {
  var h = boot();
  h.api.actions.start();
  h.sandbox.Combat.startWave(h.game.state, h.sandbox.Combat.WAVES.length - 1);
  h.key('x');
  var decoys = h.game.phrase.notes.filter(function (n) { return n.decoy; });
  assert.equal(decoys.length, 2);
  h.advanceTo(decoys[0].time);
  h.press(decoys[0].lane);
  assert.equal(decoys[0].grade, 'miss');
  assert.equal(h.game.judgement.text, 'FAKED OUT');
  h.advanceTo(decoys[1].time + 0.2);
  assert.equal(decoys[1].grade, 'perfect');
});

test('a stunned enemy is shown and skips the enemy turn', function () {
  var h = boot();
  h.api.actions.start();
  h.game.state.enemies.forEach(function (e) { e.stunned = true; });
  h.key('x');
  assert.equal(h.game.mode, 'between');
  assert.ok(h.game.banner.title.indexOf('stunned') > 0);
  h.wait(1.5);
  assert.equal(h.game.mode, 'choose');
});

test('Basic earns Sparks shown in the top bar; strong hits say so', function () {
  var h = boot();
  h.api.actions.start();
  h.key('3'); // Chime (Twang) on Breeze moths
  h.key('q');
  var phrase = h.game.phrase;
  h.playPhrase(0);
  assert.equal(h.game.state.sparks, 4);
  assert.ok(phrase.notes.length > 0);
  // Floaters from the last hits are still on screen.
  var texts = h.game.floaters.map(function (f) { return f.text; });
  assert.ok(texts.some(function (t) { return /Strong!$/.test(t); }), texts.join('|'));
  assert.ok(texts.indexOf('+2 Sparks') >= 0, texts.join('|'));
});

test('the target line says when the picked hero is strong or weak against it', function () {
  var h = boot();
  h.api.actions.start();
  h.key('1'); // Kettle (Boom) vs Breeze moths
  assert.ok(h.els.menu.innerHTML.indexOf('class="weak"') >= 0);
  h.key('3'); // Chime (Twang)
  assert.ok(h.els.menu.innerHTML.indexOf('class="strong"') >= 0);
});

test('ally skills: pick a bandmate with arrows, numbers or a click, then play', function () {
  var h = boot();
  h.api.actions.select();
  ['1', '2', '3', '7', '8', '4'].forEach(function (k) { h.key(k); });
  assert.deepEqual(Array.from(h.game.pick), ['aria', 'baton', 'brio']);
  h.api.actions.start();
  h.key('2'); // Baton
  h.key('w'); // Cue
  assert.equal(h.game.mode, 'choose');
  assert.ok(h.game.allyPick);
  assert.equal(h.game.allyPick.allyId, 'aria'); // a bandmate who can still act
  assert.ok(h.els.menu.innerHTML.indexOf('Cue on: <b>Aria</b>') >= 0);
  h.key('arrowright');
  assert.equal(h.game.allyPick.allyId, 'baton'); // may cue himself
  h.key('arrowright');
  assert.equal(h.game.allyPick.allyId, 'brio');
  h.key('escape'); // cancels the pick, doesn't pause
  assert.equal(h.game.allyPick, null);
  assert.equal(h.game.paused, false);
  h.key('w');
  h.key('3'); // number keys pick a bandmate directly
  assert.equal(h.game.mode, 'phrase');
  assert.equal(h.game.phrase.notes[0].allyId, 'brio');
  h.playPhrase(0);
  assert.equal(h.sandbox.Combat.findHero(h.game.state, 'brio').buff, 0.5);
  // Aria heals the bandmate picked with Enter.
  h.game.state.heroes[2].hp = 40;
  h.key('1');
  h.key('w');
  assert.equal(h.game.allyPick.allyId, 'brio'); // most hurt is suggested
  h.key('enter');
  assert.equal(h.game.mode, 'phrase');
  h.playPhrase(0);
  assert.ok(h.sandbox.Combat.findHero(h.game.state, 'brio').hp > 40);
});

test('clicking a hero during an ally pick picks them', function () {
  var h = boot();
  h.api.actions.select();
  ['1', '2', '3', '7', '8', '4'].forEach(function (k) { h.key(k); });
  h.api.actions.start();
  h.game.state.heroes[0].hp = 30;
  h.key('1');
  h.key('w');
  // Click on Brio, the third hero (x = 120 + 2 * 120, around y = 290).
  h.els.stage.listeners.pointerdown({ clientX: 360, clientY: 280 });
  assert.equal(h.game.mode, 'phrase');
  assert.equal(h.game.phrase.notes[0].allyId, 'brio');
});

test('Lady Lull shifts her element after she attacks', function () {
  var h = boot();
  h.api.actions.start();
  h.sandbox.Combat.startWave(h.game.state, h.sandbox.Combat.WAVES.length - 1);
  var lull = h.game.state.enemies[0];
  assert.equal(lull.element, 'twang');
  h.key('x');
  h.playPhrase(0);
  assert.equal(lull.element, 'breeze');
  assert.equal(h.game.banner.title, 'Lady Lull shifts to Breeze');
});

test('perfect play using every skill key wins with several bands', function () {
  [['aria', 'baton', 'tamba'], ['chime', 'mira', 'brio'], ['kettle', 'reed', 'aria']].forEach(function (band) {
    var h = boot();
    h.api.actions.select();
    h.game.pick = band.slice();
    h.api.actions.start();
    var used = {};
    var turn = 0;
    for (var guard = 0; guard < 400 && h.game.mode !== 'victory'; guard++) {
      if (h.game.mode === 'choose') {
        var order = ['r', 'e', 'w', 'q'];
        var start = turn++ % order.length;
        for (var i = 0; i < order.length && h.game.mode === 'choose'; i++) {
          var k = order[(start + i) % order.length];
          h.key(k);
          if (h.game.allyPick) h.key('enter');
          if (h.game.mode === 'phrase') used[k] = true;
        }
        assert.equal(h.game.mode, 'phrase', band.join('/'));
      }
      if (h.game.mode === 'phrase') h.playPhrase(0);
      else if (h.game.mode === 'waveclear') h.api.actions.nextwave();
      else if (h.game.mode === 'between') h.wait(0.1);
      else if (h.game.mode === 'defeat') assert.fail('lost with perfect play: ' + band.join('/'));
    }
    assert.equal(h.game.mode, 'victory', band.join('/'));
    assert.deepEqual(Object.keys(used).sort(), ['e', 'q', 'r', 'w'], band.join('/'));
  });
});

test('title offers Campaign and Custom battle', function () {
  var h = boot();
  var html = h.els.screen.innerHTML;
  assert.ok(html.indexOf('data-action="select">Campaign') >= 0);
  assert.ok(html.indexOf('data-action="custom">Custom battle') >= 0);
  h.api.actions.select();
  assert.equal(h.game.custom, false);
  assert.ok(h.els.screen.innerHTML.indexOf('data-action="start"') >= 0);
  assert.ok(h.els.screen.innerHTML.indexOf('Your band: <span') >= 0);
});

test('custom battle: pick a band, then 1 to 3 opponents, then fight', function () {
  var h = boot();
  h.api.actions.custom();
  assert.equal(h.game.mode, 'select');
  assert.equal(h.game.custom, true);
  var html = h.els.screen.innerHTML;
  assert.ok(html.indexOf('data-action="foes"') >= 0);
  assert.ok(html.indexOf('data-action="start"') < 0);
  ['1', '2', '3', '4', '5', '6'].forEach(function (k) { h.key(k); }); // brio, tamba, mira
  h.api.actions.foes();
  assert.equal(h.game.mode, 'foes');
  html = h.els.screen.innerHTML;
  // Every foe is on offer with its element and attack style.
  ['Mumblemoth', 'Static Slug', 'Tremble Wisp', 'Mute Golem', 'Lady Lull', 'Boom', 'Twang', 'Breeze',
    'double tap', 'between beats', 'three in a row', 'hold it!', 'skip the grey ones'].forEach(function (t) {
    assert.ok(html.indexOf(t) >= 0, t);
  });
  assert.deepEqual(Array.from(h.game.foes), ['moth', 'slug']); // default lineup
  h.key('backspace');
  h.key('backspace');
  assert.equal(h.game.foes.length, 0);
  assert.ok(h.els.screen.innerHTML.indexOf('data-action="fight" disabled') >= 0);
  h.key('b'); // Lady Lull
  h.key('b'); // a second boss is refused
  h.key('-'); // Tremble Wisp: the same key as on the band select
  h.key('-');
  h.key('9'); // the lineup is full at 3
  assert.deepEqual(Array.from(h.game.foes), ['lull', 'wisp', 'wisp']);
  assert.ok(h.els.screen.innerHTML.indexOf('data-action="addfoe" data-id="moth" style="--c:#7d8bb0" disabled') >= 0);
  h.api.actions.dropfoe({ getAttribute: function () { return '0'; } });
  assert.deepEqual(Array.from(h.game.foes), ['wisp', 'wisp']);
  h.api.actions.addfoe({ getAttribute: function () { return 'golem'; } });
  h.api.actions.fight();
  assert.equal(h.game.mode, 'choose');
  assert.deepEqual(Array.from(h.game.state.heroes, function (x) { return x.id; }), ['brio', 'tamba', 'mira']);
  assert.deepEqual(Array.from(h.game.state.enemies, function (x) { return x.type; }), ['wisp', 'wisp', 'golem']);
  assert.equal(h.game.banner.title, 'Custom battle');
  var saved = JSON.parse(h.store['pulseParade.settings.v1']);
  assert.deepEqual(saved.foes, ['wisp', 'wisp', 'golem']);
  assert.deepEqual(saved.party, ['brio', 'tamba', 'mira']);
});

test('Random fills a valid lineup of opponents', function () {
  var h = boot();
  h.api.actions.custom();
  h.api.actions.foes();
  for (var i = 0; i < 30; i++) {
    h.key('r');
    assert.ok(h.sandbox.Combat.validFoes(h.game.foes), h.game.foes.join('+'));
  }
});

function playOut(h) {
  for (var guard = 0; guard < 300 && h.game.mode !== 'victory' && h.game.mode !== 'defeat'; guard++) {
    if (h.game.mode === 'choose') {
      var before = h.game.mode;
      ['r', 'e', 'w', 'q'].forEach(function (k) {
        if (h.game.mode !== 'choose') return;
        h.key(k);
        if (h.game.allyPick) h.key('enter');
      });
      if (h.game.mode === before) h.key('x');
    }
    if (h.game.mode === 'phrase') h.playPhrase(0);
    else if (h.game.mode === 'between') h.wait(0.1);
  }
}

test('custom win shows Rematch and Change teams; Rematch replays the same fight', function () {
  var h = boot();
  h.api.actions.custom();
  h.api.actions.foes();
  h.game.foes = ['moth', 'wisp'];
  h.api.actions.fight();
  playOut(h);
  assert.equal(h.game.mode, 'victory');
  var html = h.els.screen.innerHTML;
  assert.ok(html.indexOf('YOU WIN!') >= 0);
  assert.ok(html.indexOf('Kettle, Reed, Chime vs Mumblemoth, Tremble Wisp') >= 0);
  assert.ok(html.indexOf('data-action="rematch"') >= 0);
  assert.ok(html.indexOf('data-action="custom">Change teams') >= 0);
  h.api.actions.rematch();
  assert.equal(h.game.mode, 'choose');
  assert.deepEqual(Array.from(h.game.state.enemies, function (x) { return x.type; }), ['moth', 'wisp']);
  h.game.state.heroes.forEach(function (x) { assert.equal(x.hp, x.maxHp); });
  assert.equal(h.game.state.sparks, h.sandbox.Combat.SPARK_START);
  // Change teams goes back to the band pick, then the same lineup is waiting.
  h.api.actions.custom();
  assert.equal(h.game.mode, 'select');
  assert.equal(h.game.custom, true);
  h.api.actions.foes();
  assert.deepEqual(Array.from(h.game.foes), ['moth', 'wisp']);
});

test('custom loss offers a rematch, not a wave retry', function () {
  var h = boot();
  h.api.actions.custom();
  h.api.actions.foes();
  h.game.foes = ['golem'];
  h.api.actions.fight();
  for (var guard = 0; guard < 200 && h.game.mode !== 'defeat'; guard++) {
    if (h.game.mode === 'choose') h.key('x');
    else if (h.game.mode === 'phrase') h.playPhrase(null);
    else h.wait(0.1);
  }
  assert.equal(h.game.mode, 'defeat');
  var html = h.els.screen.innerHTML;
  assert.ok(html.indexOf('data-action="rematch"') >= 0);
  assert.ok(html.indexOf('data-action="retry"') < 0);
});

test('Lady Lull phase 2: banner, faster music, red tag for Grand Hush, then a win', function () {
  var h = boot();
  h.api.actions.custom();
  h.api.actions.foes();
  h.game.foes = ['lull'];
  h.api.actions.fight();
  var C = h.sandbox.Combat;
  var lull = h.game.state.enemies[0];
  assert.equal(h.api.music.bpm, 124);
  lull.hp = Math.floor(lull.maxHp / 2) + 3; // the next hit crosses half
  h.key('1');
  h.key('q');
  h.playPhrase(0);
  assert.equal(lull.phase, C.PHASE_TWO);
  assert.equal(h.api.music.bpm, 136);
  assert.equal(h.game.banner.title, 'Lady Lull: phase 2!');
  // Let her attack: Grand Hush comes first, tagged, with a hold to keep down.
  for (var guard = 0; guard < 50 && h.game.mode !== 'phrase'; guard++) {
    if (h.game.mode === 'choose') h.key('x');
    else h.wait(0.1);
  }
  assert.equal(h.game.phrase.kind, 'enemy');
  var first = h.game.phrase.notes.filter(function (n) { return n.tag; })[0];
  assert.ok(first.tag.indexOf('GRAND HUSH') === 0);
  var hold = h.game.phrase.notes.filter(function (n) { return n.hold; })[0];
  h.playPhrase(0);
  assert.equal(hold.grade, 'perfect'); // held through the taps in the other lane
  playOut(h);
  assert.equal(h.game.mode, 'victory');
});

test('a foe that only casts: its support move shows, then the band plays', function () {
  var h = boot();
  h.api.actions.start();
  var C = h.sandbox.Combat;
  var s = h.game.state;
  s.enemies = C.newGame(1, null, ['chime']).enemies;
  s.enemies[0].hp = 10;
  s.foeSparks = 4;
  s.rng = function () { return 0; };
  h.key('x');
  assert.equal(h.game.banner.title, 'Chime plays a support move');
  assert.ok(s.enemies[0].hp > 10);
  for (var i = 0; i < 40 && h.game.mode !== 'choose'; i++) h.wait(0.1);
  assert.equal(h.game.mode, 'choose');
  assert.equal(C.readyHeroes(s).length, 3);
});

test('dust can finish the band at the start of its turn', function () {
  var h = boot();
  h.api.actions.start();
  var s = h.game.state;
  s.foeSparks = 0;
  s.heroes.forEach(function (x) { x.hp = 1; x.poison = { amount: 5, turns: 3 }; });
  h.key('x');
  h.playPhrase(0); // block everything perfectly
  for (var i = 0; i < 40 && h.game.mode !== 'defeat'; i++) h.wait(0.1);
  assert.equal(h.game.mode, 'defeat');
});

test('the opponent select offers all 12 characters plus the boss, with the band keys', function () {
  var h = boot();
  h.api.actions.custom();
  h.api.actions.foes();
  var C = h.sandbox.Combat;
  var html = h.els.screen.innerHTML;
  assert.equal(C.ENEMY_ORDER.length, 13);
  C.ENEMY_ORDER.forEach(function (type) { assert.ok(html.indexOf('data-id="' + type + '"') >= 0, type); });
  assert.ok(html.indexOf('title="144 HP') >= 0 || html.indexOf('Also plays its W, E and R: Earthshaker') >= 0);
  assert.ok(html.indexOf('ROLL') < 0 && html.indexOf('speeds up') >= 0); // Kettle's signature as a foe
  h.key('backspace');
  h.key('backspace');
  h.key('1'); // Kettle, as on the band select
  h.key('='); // Mute Golem
  assert.deepEqual(Array.from(h.game.foes), ['kettle', 'golem']);
});

test('a custom battle against band members plays to a win with perfect play', function () {
  var h = boot();
  h.api.actions.custom();
  h.api.actions.foes();
  h.game.foes = ['aria', 'baton', 'tamba'];
  h.api.actions.fight();
  for (var guard = 0; guard < 300 && h.game.mode !== 'victory'; guard++) {
    if (h.game.mode === 'choose') h.key(h.game.state.sparks >= 4 ? 'r' : 'q');
    if (h.game.mode === 'phrase') h.playPhrase(0);
    else if (h.game.mode === 'between') h.wait(0.1);
    else assert.notEqual(h.game.mode, 'defeat');
  }
  assert.equal(h.game.mode, 'victory');
});

test('a Great or Good hit says early or late; a Perfect says neither', function () {
  var h = boot();
  h.api.actions.start();
  h.key('q');
  var notes = h.game.phrase.notes;
  [[0.05, 'great', 'late'], [-0.09, 'good', 'early'], [0, 'perfect', null]].forEach(function (c, i) {
    h.advanceTo(notes[i].time + c[0]);
    h.press(notes[i].lane);
    assert.equal(h.game.judgement.grade, c[1]);
    assert.equal(h.game.judgement.side, c[2]);
  });
});

test('the result screen says how late you hit and corrects the offset', function () {
  var h = boot();
  h.game.foes = ['wisp'];
  h.api.actions.fight();
  for (var i = 0; i < 60 && h.game.mode !== 'victory'; i++) {
    if (h.game.mode === 'choose') h.key('q');
    else if (h.game.mode === 'phrase') h.playPhrase(0.04);
    else h.wait(0.05);
  }
  assert.equal(h.game.mode, 'victory');
  assert.ok(h.els.screen.innerHTML.indexOf('about 40 ms late') >= 0);
  h.api.actions.tune();
  assert.equal(h.api.settings.offsetMs, 40);
  assert.equal(JSON.parse(h.store['pulseParade.settings.v1']).offsetMs, 40);
  // The same presses now land right on the beat.
  h.api.actions.rematch();
  h.key('q');
  var n = h.game.phrase.notes[0];
  h.advanceTo(n.time + 0.04);
  h.press(n.lane);
  assert.equal(n.grade, 'perfect');
});

test('Enter leaves a focused button to the browser', function () {
  var h = boot();
  var clicks = 0;
  h.els.screen.querySelector = function () { return { click: function () { clicks++; } }; };
  h.sandbox.document.activeElement = { closest: function () { return {}; } };
  h.key('Enter');
  assert.equal(clicks, 0);
  h.sandbox.document.activeElement = { closest: function () { return null; } };
  h.key('Enter');
  assert.equal(clicks, 1);
});

var RUN = 'pulseParade.run.v1';

// Plays with perfect hits until the game reaches `mode`.
function playUntil(h, mode) {
  for (var i = 0; i < 400 && h.game.mode !== mode; i++) {
    if (h.game.mode === 'choose') h.key(h.game.state.sparks >= 4 ? 'r' : 'q');
    else if (h.game.mode === 'phrase') h.playPhrase(0);
    else if (h.game.mode === 'waveclear') h.api.actions.nextwave();
    else h.wait(0.05);
  }
  assert.equal(h.game.mode, mode);
}

test('a cleared wave is saved; Continue in a new tab goes on from the next one', function () {
  var h = boot();
  assert.equal(h.els.screen.innerHTML.indexOf('data-action="continue"'), -1);
  h.api.actions.start();
  playUntil(h, 'waveclear');
  var h2 = boot(h.store); // the tab was closed right here
  assert.ok(h2.els.screen.innerHTML.indexOf('class="primary" data-action="continue"') >= 0);
  assert.ok(h2.els.screen.innerHTML.indexOf('wave 2 of 6: Kettle, Reed, Chime') >= 0);
  h2.api.actions['continue']();
  assert.equal(h2.game.mode, 'choose');
  assert.equal(h2.game.state.wave, 1);
  assert.equal(h2.api.music.bpm, 106);
  // Winning uses the save up.
  playUntil(h2, 'victory');
  assert.equal(h2.store[RUN], undefined);
});

// Both a skill that pays Sparks back and one that only costs them.
['w', 'r'].forEach(function (key) {
  test('a reload in the middle of a skill (' + key + ') gives its Sparks back, and it can be played again', function () {
    var h = boot();
    h.api.actions.start(); // the first wave: nothing has been cleared yet
    h.key('q'); h.playPhrase(0); h.wait(0.5);
    h.key('q'); h.playPhrase(0); h.wait(0.5);
    var s = h.game.state, before = s.sparks, hero = h.game.heroId;
    var foes = s.enemies.map(function (e) { return e.hp; });
    assert.equal(before, 6);
    h.key(key);
    var cost = require('../js/combat.js').HEROES[hero].skills[key === 'w' ? 'skill1' : 'ult'].cost;
    assert.equal(s.sparks, before - cost);
    h.advanceTo(h.game.phrase.notes[0].time);
    h.press(h.game.phrase.notes[0].lane);
    var h2 = boot(h.store); // the page reloads right here
    h2.api.actions['continue']();
    assert.equal(h2.game.mode, 'choose');
    assert.equal(h2.game.state.sparks, before);
    assert.equal(h2.game.heroId, hero);
    assert.deepEqual(Array.from(h2.game.state.enemies, function (e) { return e.hp; }), Array.from(foes));
    h2.key(key);
    assert.equal(h2.game.mode, 'phrase');
    h2.playPhrase(0);
    assert.equal(h2.game.state.sparks, key === 'w' ? 6 : before - cost);
  });
});

test('a reload in the foes\' turn plays that turn, with the band as it was', function () {
  var h = boot();
  h.api.actions.start();
  for (var i = 0; i < 200 && !(h.game.phrase && h.game.phrase.kind === 'enemy'); i++) {
    if (h.game.mode === 'choose') h.key('q');
    else if (h.game.mode === 'phrase') h.playPhrase(null);
    else h.wait(0.05);
  }
  var s = h.game.state;
  assert.equal(h.game.phrase.kind, 'enemy');
  var h2 = boot(h.store);
  h2.api.actions['continue']();
  assert.equal(h2.game.phrase.kind, 'enemy');
  assert.equal(h2.game.state.sparks, s.sparks);
  assert.deepEqual(Array.from(h2.game.state.enemies, function (e) { return e.hp; }), Array.from(s.enemies, function (e) { return e.hp; }));
});

test('a new campaign keeps the old save until its first move', function () {
  var h = boot();
  h.api.actions.start();
  playUntil(h, 'waveclear');
  h.api.actions.title();
  var old = h.store[RUN];
  h.api.actions.start();
  assert.equal(h.store[RUN], old);
  h.key('q');
  assert.equal(JSON.parse(h.store[RUN]).wave, 0);
});

test('after a defeat Continue offers the same wave with a fresh band', function () {
  var h = boot();
  h.api.actions.start();
  playUntil(h, 'waveclear');
  h.api.actions.nextwave();
  for (var i = 0; i < 200 && h.game.mode !== 'defeat'; i++) {
    if (h.game.mode === 'choose') h.key('x');
    else if (h.game.mode === 'phrase') h.playPhrase(null);
    else h.wait(0.05);
  }
  assert.equal(h.game.mode, 'defeat');
  h.api.actions.title();
  h.api.actions['continue']();
  assert.equal(h.game.state.wave, 1);
  h.game.state.heroes.forEach(function (x) { assert.equal(x.hp, x.maxHp); });
});

test('a broken save and a custom battle leave the title as it was', function () {
  var h = boot({ 'pulseParade.run.v1': '{"wave":3' });
  assert.equal(h.els.screen.innerHTML.indexOf('data-action="continue"'), -1);
  h.api.actions['continue']();
  assert.equal(h.game.mode, 'title');
  h.game.foes = ['wisp'];
  h.store[RUN] = 'mine';
  h.api.actions.fight();
  playUntil(h, 'victory');
  assert.equal(h.store[RUN], 'mine');
});

test('an offset calibrated before the clock allowed for the sound rising keeps its meaning', function () {
  var KEY = 'pulseParade.settings.v1';
  assert.equal(boot({ 'pulseParade.settings.v1': '{"offsetMs":60}' }).api.settings.offsetMs, 50);
  assert.equal(boot({ 'pulseParade.settings.v1': '{"offsetMs":0}' }).api.settings.offsetMs, 0); // never calibrated
  var h = boot({ 'pulseParade.settings.v1': '{"offsetMs":60}' });
  h.key('m'); // saves
  assert.equal(boot({ 'pulseParade.settings.v1': h.store[KEY] }).api.settings.offsetMs, 50); // only once
});

test('the phrase ends when the whole band has fallen', function () {
  var h = boot();
  h.api.actions.start();
  h.game.state.heroes.forEach(function (x) { x.hp = 1; });
  h.key('x');
  var p = h.game.phrase, bus = h.api.music.chartBus;
  h.game.state.heroes.forEach(function (x, i) { x.hp = i ? 0 : 1; });
  h.advanceTo(p.notes[0].time + 0.2); // the first hit goes through
  assert.equal(h.game.phrase, null);
  assert.equal(bus.to, null); // and its song with it
  h.wait(0.8);
  assert.equal(h.game.mode, 'defeat');
});

test('a hero felled by a mirror shield stops playing', function () {
  var h = boot();
  h.api.actions.start();
  var s = h.game.state;
  s.enemies.forEach(function (e) { e.shield = 500; e.reflect = true; });
  s.heroes[0].hp = 1;
  h.key('q');
  h.advanceTo(h.game.phrase.notes[0].time);
  h.press(h.game.phrase.notes[0].lane);
  h.advanceTo(h.game.phrase.notes[0].time + 0.05);
  assert.equal(s.heroes[0].hp, 0);
  assert.equal(h.game.phrase, null);
  h.wait(0.6);
  assert.equal(h.game.mode, 'choose');
  assert.notEqual(h.game.heroId, 'kettle');
});

test('a foe felled by a mirror shield sends no more notes; the other one does', function () {
  var h = boot();
  h.game.foes = ['wisp', 'golem'];
  h.api.actions.custom();
  h.api.actions.foes();
  h.api.actions.fight();
  var s = h.game.state;
  s.foeSparks = 0;
  s.heroes.forEach(function (x) { x.shield = 500; x.reflect = true; });
  s.enemies[0].hp = 1;
  h.key('x');
  var notes = h.game.phrase.notes;
  var mine = notes.filter(function (n) { return n.attacker === s.enemies[0].uid; });
  var other = notes.filter(function (n) { return n.attacker !== s.enemies[0].uid; });
  assert.equal(mine.length, 3);
  h.advanceTo(mine[0].time + 0.12); // missed: the shield hits back
  h.sandbox.__frame();
  assert.equal(s.enemies[0].hp, 0);
  assert.ok(mine[1].dropped && mine[2].dropped);
  assert.equal(mine[2].sound.to, null);
  assert.equal(other[0].judged, false);
  assert.ok(other[0].sound.to);
  assert.equal(s.stats.miss, 1);
});

test('a long note goes on while any key of its lane is down', function () {
  var h = boot();
  h.game.pick = ['brio', 'reed', 'chime'];
  h.api.actions.start();
  h.key('q');
  var n = h.game.phrase.notes[0];
  assert.ok(n.hold);
  h.advanceTo(n.time);
  h.down({ key: 'f' });
  h.advanceTo(n.time + 0.1);
  h.down({ key: 'd' });
  h.up({ key: 'd' });
  assert.equal(n.holding, true);
  h.up({ key: 'f' });
  assert.equal(n.grade, 'miss'); // now it was let go
});

test('keys work by their place on keyboards that send other characters', function () {
  var h = boot();
  h.api.actions.start();
  h.down({ key: '\u00e9', code: 'Digit2' }); // French: 2 needs Shift
  assert.equal(h.game.heroId, 'reed');
  h.down({ key: '\u0439', code: 'KeyQ' }); // Russian
  assert.equal(h.game.mode, 'phrase');
  var n = h.game.phrase.notes[0]; // Reed starts on J
  h.advanceTo(n.time);
  h.down({ key: 'Process', code: 'KeyJ' }); // an input method is on
  assert.equal(n.grade, 'perfect');
  h.up({ key: 'Process', code: 'KeyJ' });
  assert.equal(h.game.padHeld.R, false);
  h.down({ key: undefined }); // some browsers send these for autofill
  // Letters that are only elsewhere on the keyboard keep their name.
  h.down({ key: 'm', code: 'Semicolon' });
  assert.equal(h.api.settings.muted, true);
});

test('damaged settings fall back instead of breaking the timing or the sound', function () {
  var h = boot({ 'pulseParade.settings.v1': JSON.stringify({ version: 2, offsetMs: 'x', musicVolume: null, sfxVolume: 40, muted: 'no', party: 'abc', foes: 5 }) });
  var s = h.api.settings;
  assert.deepEqual([s.offsetMs, s.musicVolume, s.sfxVolume, s.muted], [0, 0.8, 1, false]);
  h.api.actions.start();
  assert.ok(isFinite(h.api.music.musicBus.gain.value));
  h.key('q');
  assert.ok(isFinite(h.api.chartTime()));
  assert.equal(boot({ 'pulseParade.settings.v1': '{"version":2,"offsetMs":9999}' }).api.settings.offsetMs, 200);
});

test('hiding the page stops the music on every screen, and coming back brings it on', function () {
  var h = boot();
  h.api.actions.start();
  playUntil(h, 'waveclear');
  h.sandbox.document.hidden = true;
  h.sandbox.doc_visibilitychange();
  assert.equal(h.ctx().state, 'suspended');
  assert.equal(h.game.paused, false);
  h.sandbox.document.hidden = false;
  h.sandbox.doc_visibilitychange();
  assert.equal(h.ctx().state, 'running');
  // In a battle it pauses, and stays paused until you say so.
  h.api.actions.nextwave();
  h.sandbox.document.hidden = true;
  h.sandbox.doc_visibilitychange();
  h.sandbox.document.hidden = false;
  h.sandbox.doc_visibilitychange();
  assert.equal(h.game.paused, true);
  assert.equal(h.ctx().state, 'suspended');
});

test('a battle pauses when the device takes the sound away', function () {
  var h = boot();
  h.api.actions.start();
  h.key('q');
  h.ctx().state = 'interrupted'; // a phone call on iOS
  h.tick(0.3);
  h.tick(0.1);
  assert.equal(h.game.paused, false); // it may only be starting up
  h.tick(0.5);
  assert.equal(h.game.paused, true);
  h.key('escape');
  h.tick(2);
  assert.equal(h.ctx().state, 'running');
  assert.equal(h.game.mode, 'phrase');
});

test('calibrating with the sound off offers to turn it on first', function () {
  var h = boot({ 'pulseParade.settings.v1': '{"version":2,"muted":true,"sfxVolume":0}' });
  h.api.actions.calibrate();
  assert.equal(h.game.mode, 'title');
  assert.ok(h.els.screen.innerHTML.indexOf('data-action="soundon"') >= 0);
  h.api.actions.soundon();
  assert.equal(h.game.mode, 'calibrate');
  assert.equal(h.api.settings.muted, false);
  assert.ok(h.api.settings.sfxVolume > 0);
});
