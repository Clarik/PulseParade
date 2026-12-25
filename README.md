# Pulse Parade

A rhythm battle game that runs in the browser. The Hush has stolen the
festival's music; lead a three-piece parade band through six waves and win
it back. Every attack and every block is a short beat pattern: the closer you
land on the beat, the harder you hit and the less you get hurt.

## Play

Double-click `index.html`. No install, no server, no internet needed.
Works with a keyboard, a mouse or a touch screen. Sound on.

The title screen has two ways to play:

- **Campaign**: pick 3 of the 12 heroes (click, or keys 1-9, 0, - and =),
  then March! through five waves and the boss.
  It is saved in the browser after every move: **Continue** on the title
  screen goes on from that very turn, with the same band, health and Sparks
  (after a defeat, from the start of the wave with a fresh band, like Retry).
  If the page reloads in the middle of a skill, the skill was not used: its
  Sparks are back and you can play it again. A saved campaign stays until you
  win it or make the first move of a new one.
- **Custom battle**: pick your band, then pick 1 to 3 opponents from any of
  the 12 characters or the boss (one boss at most). Each card shows the
  foe's element and attack style. **Random** picks a lineup for you. It is one fight;
  afterwards **Rematch** plays it again and **Change teams** goes back to the
  band pick. Your last band and lineup are remembered.

## Controls

| Key | What it does |
| --- | --- |
| **F** (or D) | Left lane note (orange). Keep holding for long notes |
| **J** (or K) | Right lane note (blue). Keep holding for long notes |
| **1-9, 0, -, =** | Pick heroes on the band select screen (the key is on each card). Point at a card, or pick it, to see its four moves under the roster |
| **1-9, 0, -, =, B** | Add opponents on the custom battle screen: the same key as on the band select, **B** for the boss (**Backspace** removes the last, **R** random). Hover a card for its HP and damage |
| **1 2 3** | Pick the hero in that place |
| **Q** | Basic (free, earns up to 2 Sparks) |
| **W** | Skill 1 (1 Spark, earns up to 2) |
| **E** | Skill 2 (2 Sparks) |
| **R** | Ultimate (4 Sparks) |
| **Left / Right** | Change target (or click an enemy) |
| **Enter** | Play a heal or cue on the picked bandmate (or press its key again) |
| **X** | End turn early |
| **Esc** / **P** | Pause (settings are there too: timing offset, music volume, effects volume, mute). A phrase counts 3, 2, 1 before it goes on; hold a long note's key again during the count to keep it |
| **M** or the speaker button | Mute or unmute all sound (saved, like every setting) |
| **H** or **?** button | Show or hide the controls panel |
| **Enter** | Confirm on title and result screens |

Skills aimed at a bandmate (Aria's heals, Baton's Cue) ask who first: pick
them with **Left / Right**, their number, or a click, then **Enter**. **Esc**
cancels.

The two big **F** and **J** pads do the same as the keys, for mouse and touch.
On a phone held upright they sit under the stage; on its side there is one
under each thumb. While you pick a move, the menu takes their place.

## How a fight works

1. **Your turn.** Each hero acts once. Pick a hero, a move and a target.
2. **Play the phrase.** Notes scroll in from the right. Hit each one as it
   crosses the ring on the left, in time with the music. Or watch the one who
   plays: an outline of their shape closes in on them for each note, orange
   for F and blue for J. Press when it fits. Foes have one when they attack;
   a fake has none.
   - Perfect (within 30 ms): 150% damage
   - Great (within 65 ms): 120%
   - Good (within 110 ms): 80%
   - Miss: nothing, and your combo resets
   - Combo adds +3% per note in a row, up to +30%.
   - Notes sit on the song's own beat: F more often with the kick, J with
     the snare, and the ones between with the hats. Basic keeps both keys
     busy for a bar (7 to 9 notes). Skill 1 goes on a little longer with a
     quick extra note into a beat, and Skill 2 and the Ultimate for up to two
     bars with more of them, so they are the hardest to land.
   - The song never stops. Its drums, bass and chords play on from the start
     of a fight to the end, through your moves and the foes' turn. Every song
     has the same basic beat (kick on 1 and 3, snare on 2 and 4), and a move
     starts on the next bar after a count-in, so its notes fall on that beat.
   - Your notes are the song's melody. While you choose, the band plays it;
     during a move it rests and your character plays it instead, one tone for
     each note on the track. Where the chart has more notes than the melody,
     J goes up and F goes down. A long note rings for as long as you hold it,
     and a fake is a beat the melody leaves out.
   - Bigger moves lift the song: open hats for Skill 1, quick hats for Skill
     2, and both with a crash and high chords for the Ultimate.
   - Your key press makes no sound when it hits a note (it would reach the
     speakers late), and a note you let go by stays quiet. Only a wrong press
     is heard: a thud for a fake or a long note let go early, a soft tap when
     there was no note. The music volume covers the song and your notes in it, the effects
     volume the rest.
3. **Sparks.** The band shares up to 6 Sparks (you start with 2). Basic and
   Skill 1 earn 1 Spark when at least 25% of their notes are Great or Perfect
   and 2 at 75%. Good hits do damage but earn no Sparks.
   Skill 1 costs 1, Skill 2 costs 2, the Ultimate 4.
4. **Elements.** Every hero and enemy is Boom, Twang or Breeze.
   Boom beats Twang, Twang beats Breeze, Breeze beats Boom. A strong hit does
   x1.5 damage ("Strong!"), a weak one x0.75 ("Weak"), and it works the same
   way when enemies hit you. The target line in the menu tells you which.
5. **Enemy turn.** Red-ringed notes are enemy attacks; the letter on each is
   the hero it is aimed at, and a star means it hits the whole band. Hit them on the beat to block: Perfect blocks
   everything, Great lets 25% through, Good 60%, a miss all of it.
6. Clear a wave and the band rests: everyone heals 30% and fallen heroes get
   back up. Lose, and you can retry the same wave.

### Note types

- **Tap**: a circle. Hit it on the beat.
- **Hold**: a circle with a long bar. Press on the beat and keep holding
  until the bar ends. Letting go early counts as a miss.
- **Fake**: grey, dashed and crossed out. Don't press it. Leaving it alone
  dodges; pressing it hits you as hard as a missed block.

### The band (pick 3 of 12)

| Hero | Element | Q Basic | W Skill 1 (1) | E Skill 2 (2) | R Ultimate (4) |
| --- | --- | --- | --- | --- | --- |
| **Kettle**, drummer, 120 HP | Boom | Thump: one enemy | Rumble: all enemies | Thunder Roll: one enemy, big | Earthshaker: all enemies, and if half the notes land every enemy's next attack is 40% softer |
| **Reed**, piper, 95 HP | Breeze | Gust Trill: all enemies | Piercing Whistle: one enemy | Echo Storm: all enemies | Hurricane Reel: all enemies, and every enemy takes it as Strong |
| **Chime**, bell keeper, 100 HP | Twang | Ding: one enemy | Little Peal: small band heal | Soothing Peal: band heal | Sanctuary Bells: band heal, then more healing at the start of your next two turns |
| **Brio**, fiddler, 105 HP | Twang | Long Bow: two held notes, tapping with the other hand | Pizzicato: quick plucks | Crescendo: +16% power per hit in a row | Grand Cadenza: +22% per hit in a row |
| **Tamba**, tambourinist, 125 HP | Boom | Jingle: one enemy | Jangle Guard: small shields | Shake Shield: shields soak hits until your next turn | Mirror Shake: shields that hit the attacker back |
| **Mira**, horn player, 110 HP | Breeze | Blare: one enemy | Fanfare: all enemies | Stagger Blast: all Great or better stuns one enemy | Sonic Boom: all enemies, all Great or better stuns them all |
| **Aria**, singer, 100 HP | Breeze | Hum: one enemy | Soft Verse: heal one bandmate | Mending Song: big heal on one bandmate | Curtain Call: heal one bandmate, or bring a fallen one back |
| **Baton**, conductor, 115 HP | Twang | Baton Tap: one enemy | Cue: one bandmate's next attack +20% (all Good) to +50% (all Perfect) | Sharp Cutoff: one enemy | Da Capo: everyone else who has played this turn plays again (half the notes must land) |
| **Mumblemoth**, duster, 105 HP | Breeze | Flutter: one enemy | Itchy Dust: one enemy, and sleepy dust that hurts it for 3 turns | Dust Cloud: all enemies, a little dust each | Lullaby Swarm: all enemies, heavy dust |
| **Static Slug**, charger, 130 HP | Boom | Crackle: off-beat hits | Static Build: weak hits that earn up to 3 Sparks | Jolt: all enemies | Overload: one enemy, +50% power for every Spark left after paying, and spends them all |
| **Tremble Wisp**, flurry, 100 HP | Twang | Shiver: nine notes without a gap | Cold Flicker: all enemies | Rattle Run: one enemy, long run | Shatter: one enemy, +5% per note of your combo (up to 30) |
| **Mute Golem**, wall, 150 HP | Boom | Slam: a long hold with hits around it | Pebble Toss: one enemy | Quake Step: all enemies | Stone Wall: until your next turn every enemy attack aims at the Golem and does half damage (half the notes must land) |

A stunned enemy can't be stunned again until it has attacked once. Heals and
cues can't pick a fallen bandmate; only Aria's ultimate brings one back.
Every hero's ultimate does something no other ultimate does. Sleepy dust
on a foe ticks at the start of the enemy turn, and on a hero at the start of
your turn; a stronger dose replaces a weaker one.

### The foes

All 12 characters can be fought too. Each has its own attack rhythm, and a
red tag over its first note tells you what is coming:

| Foe | Element | Signature attack (its Q) |
| --- | --- | --- |
| **Mumblemoth** | Breeze | Flutter: two quick taps in one lane |
| **Static Slug** | Boom | Crackle: two hits between the beats |
| **Tremble Wisp** | Twang | Shiver: three hits in a row |
| **Mute Golem** | Boom | Slam: one long hold, very heavy |
| **Kettle** | Boom | Drum Roll: speeds up |
| **Reed** | Breeze | Swirl: left, right, left, right |
| **Chime** | Twang | Ding-Dong: a fake, then the real one |
| **Brio** | Twang | Long Bow: two holds |
| **Tamba** | Boom | Shake: short, long, short |
| **Mira** | Breeze | Blare: one, then two |
| **Aria** | Breeze | Trill: quick swaps |
| **Baton** | Twang | Count-In: skip two, hit two |
| **Lady Lull** (boss) | starts Twang, shifts after every attack | Feint: real hits mixed with fakes |

Foes also play their W, E and R. They share their own Sparks (start 2, up
to 6, shown top right as FOE SPARKS) and earn them from Q and W notes
that get through your block: a Good block or a miss counts as the foe's
Great hit, a Great or Perfect block earns it nothing. A foe
plays its ultimate when it can afford it, and often W or E. Their attacks
are notes to block; a missed note of a stunning, rattling or dusting move
stuns that hero (it sits out your next turn), weakens its next hit, or
dusts it. Heals, shields, Stone Wall, cues and Da Capo take effect at once.
Band members have 1.8 times their HP when they fight as foes.

The campaign: moths, slugs, wisps and a golem in the first four waves, then
three rival players (Kettle, Chime and Mira) won over by the Hush, then the
boss. The music speeds up every wave (100 to 124 BPM).

**Lady Lull** fights alone in the last wave, in two phases. When her health
falls to half, a "phase 2" banner shows, the music jumps 12 BPM faster and
she gains **Grand Hush**: one long hold in one lane while hits (and one fake)
come in the other lane, so keep the hold down while you tap. From then on
she alternates Grand Hush and Feint, Grand Hush first, and keeps changing
element. She glows red in phase 2. She is the boss in Custom battle too.

## Timing calibration

Speakers and Bluetooth headphones add delay. On the title screen choose
**Calibrate timing** and tap along to 8 clicks; the game measures how late or
early you land and sets the **Timing offset** for you. You can also move the
slider by hand (title or pause screen). Settings are saved in the browser.

While you play, a Great or Good hit says whether it was **early** or **late**.
After a fight the result screen tells you which side of the beat you usually
land on, and **Correct the offset** moves the timing offset by that much.

## How it is built

Plain HTML, CSS and JavaScript, classic scripts, no libraries.

- `js/rhythm.js`: timing windows, grading, note judging, calibration math.
- `js/combat.js`: heroes, skills, Sparks, elements, enemies, waves, custom
  lineups, beat patterns, damage and blocking.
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
balance check that a skilled player wins with every one of the 220 possible
bands while a player who misses half the notes loses, and beats any single
foe in a custom battle. `node tests/sim.js`
prints win rates per play style.
