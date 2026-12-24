/*
 * Rhythm timing: grading windows, note judging and calibration.
 * Pure functions, no DOM or audio. Works as a classic browser script
 * (window.Rhythm) and as a Node module (for tests).
 * All times are in seconds on the music clock.
 *
 * Note types:
 *   tap   - press on the beat.
 *   hold  - has `hold` (beats): press on the beat and keep holding until it ends.
 *   decoy - has `decoy: true`: a fake. Pressing it counts as a miss,
 *           letting it pass counts as perfect.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Rhythm = api;
})(this, function () {
  'use strict';

  // Half-widths of each timing window, in seconds.
  var WINDOWS = { perfect: 0.03, great: 0.065, good: 0.11 };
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
      if (n.hold) note.endTime = startTime + (n.beat + n.hold) * spb;
      note.judged = false;
      note.holding = false;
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
  // lane inside the Good window. Returns that note or null.
  // A tap is judged at once. A decoy is judged as a miss. A hold starts
  // holding (note.pressGrade) and is judged later by releasePress/updateHolds.
  function judgePress(notes, lane, time) {
    var best = null;
    var bestAbs = Infinity;
    for (var i = 0; i < notes.length; i++) {
      var n = notes[i];
      if (n.judged || n.holding || n.lane !== lane) continue;
      var dt = time - n.time;
      var a = Math.abs(dt);
      if (a <= WINDOWS.good && a < bestAbs) {
        best = n;
        bestAbs = a;
      }
    }
    if (!best) return null;
    best.dt = time - best.time;
    if (best.decoy) {
      best.judged = true;
      best.grade = 'miss';
    } else if (best.hold) {
      best.holding = true;
      best.pressGrade = grade(best.dt);
    } else {
      best.judged = true;
      best.grade = grade(best.dt);
    }
    return best;
  }

  // Letting go of `lane`. Ends a hold: full grade if held to (nearly) the end,
  // a miss if let go too early. Returns the judged hold note or null.
  function releasePress(notes, lane, time) {
    for (var i = 0; i < notes.length; i++) {
      var n = notes[i];
      if (!n.holding || n.lane !== lane) continue;
      n.holding = false;
      n.judged = true;
      n.grade = time >= n.endTime - WINDOWS.good ? n.pressGrade : 'miss';
      return n;
    }
    return null;
  }

  // Holds still held when they end are complete. Returns the notes just judged.
  function updateHolds(notes, time) {
    var done = [];
    for (var i = 0; i < notes.length; i++) {
      var n = notes[i];
      if (n.holding && time >= n.endTime) {
        n.holding = false;
        n.judged = true;
        n.grade = n.pressGrade;
        done.push(n);
      }
    }
    return done;
  }

  // Time the last note of a list finishes.
  function lastTime(notes) {
    var t = -Infinity;
    for (var i = 0; i < notes.length; i++) t = Math.max(t, notes[i].endTime || notes[i].time);
    return t;
  }

  // Mark every unjudged note that is past the Good window without a press:
  // a miss, or a perfect for a decoy you rightly left alone.
  // Returns the notes that were just judged.
  function expireNotes(notes, time) {
    var missed = [];
    for (var i = 0; i < notes.length; i++) {
      var n = notes[i];
      if (!n.judged && !n.holding && time - n.time > WINDOWS.good) {
        n.judged = true;
        n.grade = n.decoy ? 'perfect' : 'miss';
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
    return median(diffs);
  }

  // Middle value of a list, or null when it is empty.
  function median(list) {
    if (!list.length) return null;
    var s = list.slice().sort(function (a, b) { return a - b; });
    var mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  return {
    WINDOWS: WINDOWS,
    GRADES: GRADES,
    grade: grade,
    secondsPerBeat: secondsPerBeat,
    scheduleNotes: scheduleNotes,
    nextBeatAfter: nextBeatAfter,
    judgePress: judgePress,
    releasePress: releasePress,
    updateHolds: updateHolds,
    lastTime: lastTime,
    expireNotes: expireNotes,
    allJudged: allJudged,
    calibrationOffset: calibrationOffset,
    median: median
  };
});
