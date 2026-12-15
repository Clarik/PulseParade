# Pulse Parade

A rhythm battle game that runs in the browser. The Hush has stolen the
festival's music; lead a three-piece parade band through five waves and win
it back. Every attack and every block is a short beat pattern: the closer you
land on the beat, the harder you hit and the less you get hurt.

## Play

Double-click `index.html`. No install, no server, no internet needed.
Works with a keyboard, a mouse or a touch screen. Sound on.

Start the parade, pick 3 of the 6 heroes (click or keys 1-6), then March!

## Controls

| Key | What it does |
| --- | --- |
| **F** (or D) | Left lane note (orange). Keep holding for long notes |
| **J** (or K) | Right lane note (blue). Keep holding for long notes |
| **1-6** | Pick heroes on the band select screen |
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

### Note types

- **Tap**: a circle. Hit it on the beat.
- **Hold**: a circle with a long bar. Press on the beat and keep holding
  until the bar ends. Letting go early counts as a miss.
- **Fake**: grey, dashed and crossed out. Don't press it. Leaving it alone
  dodges; pressing it hits you as hard as a missed block.

### The band (pick 3)

| Hero | Attack (Q) | Special (E) |
| --- | --- | --- |
| **Kettle**, drummer | Thump: one enemy | Thunder Roll (50): one enemy, big |
| **Reed**, piper | Gust Trill: all enemies | Echo Storm (50): all enemies, big |
| **Chime**, bell keeper | Ding: one enemy | Soothing Peal (50): heals the band |
| **Brio**, fiddler | Long Bow: two held notes | Crescendo (50): each hit in a row adds +25% power |
| **Tamba**, tambourinist | Jingle: one enemy | Shake Shield (40): shields soak enemy hits until your next turn |
| **Mira**, horn player | Blare: one enemy | Stagger Blast (40): if every note is Great or better, the enemy skips its next attack |

A stunned enemy can't be stunned again until it has attacked once.

### The Hush

Each enemy attacks with its own rhythm, and a red tag over its first note
tells you what is coming:

| Enemy | Attack |
| --- | --- |
| **Mumblemoth** | Flutter: two quick taps in one lane |
| **Static Slug** | Crackle: two hits between the beats |
| **Tremble Wisp** | Shiver: three hits inside one beat |
| **Mute Golem** | Slam: one long hold, very heavy |
| **Lady Lull** (boss) | Feint: real hits mixed with fakes |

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
balance check that a skilled player wins with every possible band while a
player who misses half the notes loses.
