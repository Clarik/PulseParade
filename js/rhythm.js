/*
 * Rhythm timing: grading windows, note judging and calibration.
 * Pure functions, no DOM or audio. Works as a classic browser script
 * (window.Rhythm) and as a Node module (for tests).
 * All times are in seconds on the music clock.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Rhythm = api;
})(this, function () {
  'use strict';

  // Half-widths of each timing window, in seconds.
  var WINDOWS = { perfect: 0.045, great: 0.09, good: 0.14 };
  var GRADES = ['perfect', 'great', 'good', 'miss'];

  // Grade a single press by how far it was from the note (dt = press - note).
  // Returns null when the press is outside every window.
  function grade(dt) {
    var a = Math.abs(dt);
    if (a <= WINDOWS.perfect) return 'perfect';
    if (a <= WINDOWS.great) return 'great';
    if (a <= WINDOWS.good) return 'good';
    return null;
  }

  function secondsPerBeat(bpm) {
    return 60 / bpm;
  }

  // Turn a pattern (notes with a `beat` offset) into notes with absolute times.
  function scheduleNotes(pattern, startTime, bpm) {
    var spb = secondsPerBeat(bpm);
    return pattern.map(function (n) {
      var note = {};
      for (var k in n) note[k] = n[k];
      note.time = startTime + n.beat * spb;
      note.judged = false;
      note.grade = null;
      return note;
    });
  }

  // First beat time on the grid (origin + k * spb) that is at least `minLead` after `now`.
  function nextBeatAfter(now, origin, bpm, minLead, beatsPerGroup) {
    var spb = secondsPerBeat(bpm);
    var group = (beatsPerGroup || 1) * spb;
    var k = Math.ceil((now + (minLead || 0) - origin) / group - 1e-9);
    return origin + k * group;
  }

  // Judge a press in `lane` at `time`. Picks the closest unjudged note in that
  // lane inside the Good window. Marks it judged. Returns the result or null.
  function judgePress(notes, lane, time) {
    var best = null;
    var bestAbs = Infinity;
    for (var i = 0; i < notes.length; i++) {
      var n = notes[i];
      if (n.judged || n.lane !== lane) continue;
      var dt = time - n.time;
      var a = Math.abs(dt);
      if (a <= WINDOWS.good && a < bestAbs) {
        best = n;
        bestAbs = a;
      }
    }
    if (!best) return null;
    best.judged = true;
    best.dt = time - best.time;
    best.grade = grade(best.dt);
    return best;
  }

  // Mark every unjudged note that is past the Good window as a miss.
  // Returns the notes that were just missed.
  function expireNotes(notes, time) {
    var missed = [];
    for (var i = 0; i < notes.length; i++) {
      var n = notes[i];
      if (!n.judged && time - n.time > WINDOWS.good) {
        n.judged = true;
        n.grade = 'miss';
        missed.push(n);
      }
    }
    return missed;
  }

  function allJudged(notes) {
    for (var i = 0; i < notes.length; i++) if (!notes[i].judged) return false;
    return true;
  }

  // Calibration: given tap times and the click times they answer, return the
  // median lateness in seconds (positive = taps land late). Each tap is paired
  // with the nearest click; taps more than half a beat away are ignored.
  function calibrationOffset(taps, clicks, maxGap) {
    var gap = maxGap || 0.25;
    var diffs = [];
    taps.forEach(function (t) {
      var best = null;
      clicks.forEach(function (c) {
        if (best === null || Math.abs(t - c) < Math.abs(t - best)) best = c;
      });
      if (best !== null && Math.abs(t - best) <= gap) diffs.push(t - best);
    });
    if (diffs.length === 0) return null;
    diffs.sort(function (a, b) { return a - b; });
    var mid = Math.floor(diffs.length / 2);
    return diffs.length % 2 ? diffs[mid] : (diffs[mid - 1] + diffs[mid]) / 2;
  }

  return {
    WINDOWS: WINDOWS,
    GRADES: GRADES,
    grade: grade,
    secondsPerBeat: secondsPerBeat,
    scheduleNotes: scheduleNotes,
    nextBeatAfter: nextBeatAfter,
    judgePress: judgePress,
    expireNotes: expireNotes,
    allJudged: allJudged,
    calibrationOffset: calibrationOffset
  };
});
