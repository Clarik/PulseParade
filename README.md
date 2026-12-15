# Pulse Parade

A rhythm battle game that runs in the browser. The Hush has stolen the
festival's music; lead a three-piece parade band through five waves and win
it back. Every attack and every block is a short beat pattern: the closer you
land on the beat, the harder you hit and the less you get hurt.

## Play

Double-click `index.html`. No install, no server, no internet needed.
Works with a keyboard, a mouse or a touch screen. Sound on.

## Controls

| Key | What it does |
| --- | --- |
| **F** (or D) | Left lane note (orange) |
| **J** (or K) | Right lane note (blue) |
| **1 2 3** | Pick Kettle, Reed or Chime |
| **Q** | Attack |
| **E** | Special (costs 50 groove) |
| **Left / Right** | Change target (or click an enemy) |
| **X** | End turn early |
| **Esc** / **P** | Pause (settings are there too) |
| **H** or **?** button | Show or hide the controls panel |
| **Enter** | Confirm on title and result screens |

The two big **F** and **J** pads under the screen do the same as the keys,
for mouse and touch.

## How a fight works

1. **Your turn.** Each hero acts once. Pick a hero, a move and a target.
2. **Play the phrase.** Notes scroll in from the right. Hit each one as it
   crosses the ring on the left, in time with the music.
   - Perfect (within 45 ms): 150% damage
   - Great (within 90 ms): 120%
   - Good (within 140 ms): 80%
   - Miss: nothing, and your combo resets
   - Combo adds +3% per note in a row, up to +30%.
3. **Groove.** Good hits fill the groove meter. Specials cost 50.
4. **Enemy turn.** Red-ringed notes are enemy attacks; the letter on each is
   the hero it is aimed at. Hit them on the beat to block: Perfect blocks
   everything, Great lets 25% through, Good 60%, a miss all of it.
5. Clear a wave and the band rests: everyone heals 30% and fallen heroes get
   back up. Lose, and you can retry the same wave.

### The band

- **Kettle**, drummer: Thump (one enemy), Thunder Roll (one enemy, big).
- **Reed**, piper: Gust Trill (all enemies), Echo Storm (all enemies, big).
- **Chime**, bell keeper: Ding (one enemy), Soothing Peal (heals the band).

### The Hush

Mumblemoth, Static Slug, Mute Golem, and Lady Lull at the end of wave 5.
The music speeds up every wave (100 to 124 BPM).

## Timing calibration

Speakers and Bluetooth headphones add delay. On the title screen choose
**Calibrate timing** and tap along to 8 clicks; the game measures how late or
early you land and sets the **Timing offset** for you. You can also move the
slider by hand (title or pause screen). Settings are saved in the browser.

## How it is built

Plain HTML, CSS and JavaScript, classic scripts, no libraries.

- `js/rhythm.js`: timing windows, grading, note judging, calibration math.
- `js/combat.js`: heroes, enemies, waves, beat patterns, damage and blocking.
- `js/audio.js`: all music and sound made live with the Web Audio API. Notes
  are scheduled ahead on the audio clock, and key presses are converted to
  that same clock, so judging does not depend on the frame rate.
- `js/game.js`: screens, menus, input, drawing on a canvas.

## Tests

Needs Node 18 or newer:

```
npm test
```

Covers timing grades, damage math, blocking, the music scheduler (with a fake
audio clock), a headless run of the whole game from title to victory, and a
balance check that a skilled player always wins while a player who misses
half the notes loses.
