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
  h.sandbox.Combat.startWave(h.game.state, 4);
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

test('ally skills: pick a bandmate with arrows, numbers or Enter, then play', function () {
  var h = boot();
  h.api.actions.select();
  ['1', '2', '3', '7', '1', '4'].forEach(function (k) { h.key(k); });
  assert.deepEqual(Array.from(h.game.pick), ['aria', 'kettle', 'brio']);
  h.api.actions.start();
  h.game.state.heroes[2].hp = 40;
  h.key('1'); // Aria
  h.key('w'); // Soft Verse
  assert.equal(h.game.mode, 'choose');
  assert.equal(h.game.allyPick.allyId, 'brio'); // most hurt is suggested
  assert.ok(h.els.menu.innerHTML.indexOf('Soft Verse on: <b>Brio</b>') >= 0);
  h.key('arrowright');
  assert.equal(h.game.allyPick.allyId, 'aria'); // may heal herself
  h.key('arrowright');
  assert.equal(h.game.allyPick.allyId, 'kettle');
  h.key('escape'); // cancels the pick, doesn't pause
  assert.equal(h.game.allyPick, null);
  assert.equal(h.game.paused, false);
  h.key('w');
  h.key('3'); // number keys pick a bandmate directly
  assert.equal(h.game.mode, 'phrase');
  assert.equal(h.game.phrase.notes[0].allyId, 'brio');
  h.playPhrase(0);
  assert.ok(h.sandbox.Combat.findHero(h.game.state, 'brio').hp > 40);

  var h2 = boot();
  h2.api.actions.select();
  ['1', '2', '3', '7', '1', '4'].forEach(function (k) { h2.key(k); });
  h2.api.actions.start();
  h2.game.state.heroes[1].hp = 30;
  h2.key('1');
  h2.key('w');
  h2.key('enter'); // plays on the suggested bandmate
  assert.equal(h2.game.mode, 'phrase');
  assert.equal(h2.game.phrase.notes[0].allyId, 'kettle');
});

test('clicking a hero during an ally pick picks them', function () {
  var h = boot();
  h.api.actions.select();
  ['1', '2', '3', '7', '1', '4'].forEach(function (k) { h.key(k); });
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
  h.sandbox.Combat.startWave(h.game.state, 4);
  var lull = h.game.state.enemies[0];
  assert.equal(lull.element, 'twang');
  h.key('x');
  h.playPhrase(0);
  assert.equal(lull.element, 'breeze');
  assert.equal(h.game.banner.title, 'Lady Lull shifts to Breeze');
});

test('perfect play using every skill key wins with several bands', function () {
  [['aria', 'reed', 'tamba'], ['chime', 'mira', 'brio'], ['kettle', 'reed', 'aria']].forEach(function (band) {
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
