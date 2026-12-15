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

test('perfect play wins all five waves', function () {
  var h = boot();
  h.api.actions.start();
  h.sandbox.__frame();
  assert.equal(h.game.mode, 'choose');
  var phrases = 0;
  var waves = 0;
  for (var guard = 0; guard < 200 && h.game.mode !== 'victory'; guard++) {
    if (h.game.mode === 'choose') {
      // Use the special when there is groove for it, else the attack.
      var hero = h.game.heroId;
      h.key(h.game.state.groove >= 50 && hero !== 'chime' ? 'e' : 'q');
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
  assert.equal(waves, 4);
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
  var notes = h.playPhrase(0.07); // 70 ms late
  notes.forEach(function (n) { assert.equal(n.grade, 'great'); });
  h.api.settings.offsetMs = 70;
  if (h.game.mode !== 'choose') h.wait(0.5);
  h.key('q');
  notes = h.playPhrase(0.07);
  notes.forEach(function (n) { assert.equal(n.grade, 'perfect'); });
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

test('menu keys pick heroes and targets; specials need groove', function () {
  var h = boot();
  h.api.actions.start();
  h.sandbox.__frame();
  h.key('2');
  assert.equal(h.game.heroId, 'reed');
  var first = h.game.targetUid;
  h.key('arrowright');
  assert.notEqual(h.game.targetUid, first);
  h.key('e'); // no groove yet
  assert.equal(h.game.mode, 'choose');
  assert.equal(h.game.banner.title, 'Not enough groove');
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
  assert.equal(h.game.paused, false);
  assert.equal(h.game.mode, 'phrase');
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
