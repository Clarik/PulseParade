'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var R = require('../js/rhythm.js');

test('grade: windows map to Perfect / Great / Good', function () {
  assert.equal(R.grade(0), 'perfect');
  assert.equal(R.grade(0.03), 'perfect');
  assert.equal(R.grade(-0.03), 'perfect');
  assert.equal(R.grade(0.031), 'great');
  assert.equal(R.grade(-0.065), 'great');
  assert.equal(R.grade(0.066), 'good');
  assert.equal(R.grade(-0.11), 'good');
});

test('grade: outside the Good window is null', function () {
  assert.equal(R.grade(0.111), null);
  assert.equal(R.grade(-0.5), null);
});

test('scheduleNotes converts beats to seconds and copies fields', function () {
  var notes = R.scheduleNotes([{ beat: 0, lane: 'L' }, { beat: 1.5, lane: 'R', x: 7 }], 10, 120);
  assert.equal(notes[0].time, 10);
  assert.equal(notes[1].time, 10.75);
  assert.equal(notes[1].x, 7);
  assert.equal(notes[1].judged, false);
});

test('nextBeatAfter lands on the beat grid with enough lead', function () {
  // 120 bpm = 0.5 s per beat, grid starts at 1.0
  assert.equal(R.nextBeatAfter(2.1, 1.0, 120, 0), 2.5);
  assert.equal(R.nextBeatAfter(2.5, 1.0, 120, 0), 2.5);
  assert.equal(R.nextBeatAfter(2.1, 1.0, 120, 1.0), 3.5);
  // bar boundaries (4 beats = 2 s): 1, 3, 5 ...
  assert.equal(R.nextBeatAfter(3.2, 1.0, 120, 0, 4), 5);
});

test('judgePress picks the closest unjudged note in the right lane', function () {
  var notes = R.scheduleNotes([
    { beat: 0, lane: 'L' }, { beat: 0, lane: 'R' }, { beat: 0.25, lane: 'L' }
  ], 0, 120); // L at 0 and 0.125
  var r = R.judgePress(notes, 'L', 0.1);
  assert.equal(r, notes[2]);
  assert.equal(r.grade, 'perfect');
  var r2 = R.judgePress(notes, 'L', 0.1);
  assert.equal(r2, notes[0]);
  assert.equal(r2.grade, 'good');
  assert.equal(R.judgePress(notes, 'L', 0.1), null);
  assert.equal(notes[1].judged, false);
});

test('judgePress ignores presses far from any note', function () {
  var notes = R.scheduleNotes([{ beat: 0, lane: 'L' }], 5, 120);
  assert.equal(R.judgePress(notes, 'L', 5.3), null);
  assert.equal(notes[0].judged, false);
});

test('expireNotes marks late notes as misses only once', function () {
  var notes = R.scheduleNotes([{ beat: 0, lane: 'L' }, { beat: 2, lane: 'L' }], 0, 120);
  assert.deepEqual(R.expireNotes(notes, 0.1), []);
  var m = R.expireNotes(notes, 0.2);
  assert.equal(m.length, 1);
  assert.equal(m[0].grade, 'miss');
  assert.equal(R.expireNotes(notes, 0.3).length, 0);
  assert.equal(R.allJudged(notes), false);
  R.expireNotes(notes, 2);
  assert.equal(R.allJudged(notes), true);
});

test('calibrationOffset returns the median lateness', function () {
  var clicks = [1, 1.5, 2, 2.5, 3];
  var taps = [1.04, 1.56, 2.03, 2.55, 3.2];
  assert.ok(Math.abs(R.calibrationOffset(taps, clicks) - 0.05) < 1e-9);
});

test('calibrationOffset ignores stray taps and handles no data', function () {
  assert.equal(R.calibrationOffset([], [1, 2]), null);
  assert.equal(R.calibrationOffset([1.4], [1, 2]), null);
  var off = R.calibrationOffset([0.98, 2.02], [1, 2]);
  assert.ok(Math.abs(off) < 1e-9);
});

test('hold: press on the beat and keep holding to the end', function () {
  var notes = R.scheduleNotes([{ beat: 0, lane: 'L', hold: 2 }], 0, 120); // 0 to 1 s
  assert.equal(notes[0].endTime, 1);
  var n = R.judgePress(notes, 'L', 0.06);
  assert.equal(n, notes[0]);
  assert.equal(n.judged, false);
  assert.equal(n.pressGrade, 'great');
  assert.deepEqual(R.expireNotes(notes, 0.5), []); // held notes never expire
  assert.deepEqual(R.updateHolds(notes, 0.9), []);
  var done = R.updateHolds(notes, 1.0);
  assert.equal(done.length, 1);
  assert.equal(notes[0].grade, 'great');
  assert.equal(R.lastTime(notes), 1);
});

test('hold: letting go early is a miss, letting go near the end is fine', function () {
  var a = R.scheduleNotes([{ beat: 0, lane: 'R', hold: 2 }], 0, 120);
  R.judgePress(a, 'R', 0);
  assert.equal(R.releasePress(a, 'R', 0.5).grade, 'miss');
  var b = R.scheduleNotes([{ beat: 0, lane: 'R', hold: 2 }], 0, 120);
  R.judgePress(b, 'R', 0);
  assert.equal(R.releasePress(b, 'L', 0.95), null); // other lane
  assert.equal(R.releasePress(b, 'R', 0.9).grade, 'perfect');
});

test('hold: never pressed expires as a miss', function () {
  var notes = R.scheduleNotes([{ beat: 0, lane: 'L', hold: 2 }], 0, 120);
  assert.equal(R.expireNotes(notes, 0.2)[0].grade, 'miss');
});

test('decoy: pressing it is a miss, leaving it is a perfect', function () {
  var notes = R.scheduleNotes([{ beat: 0, lane: 'L', decoy: true }, { beat: 1, lane: 'L', decoy: true }], 0, 120);
  assert.equal(R.judgePress(notes, 'L', 0.02).grade, 'miss');
  var left = R.expireNotes(notes, 0.7);
  assert.equal(left.length, 1);
  assert.equal(left[0].grade, 'perfect');
});

test('median: the middle value, whatever the order, and null for nothing', function () {
  assert.equal(R.median([]), null);
  assert.equal(R.median([3, 1, 2]), 2);
  assert.equal(R.median([4, 1, 3, 2]), 2.5);
});
