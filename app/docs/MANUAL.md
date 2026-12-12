# BLOOM manual

BLOOM is an instrument of resonators for the M-VAVE FM-1: strings, gongs, bowls and bars, drums, and a tape deck of
old voices, through a delay, a room and tape wow.

## The screen

![BLOOM's screen: the sound's number and name at the top, the plate in the middle, four values with bars at the bottom](img/screen-gong.png "BOWED GONG")

- **Top:** the sound's number and name, and its model on the right.
- **Middle:** the plate. Sand lies on the lines where a vibrating plate is still. While a note sounds the sand is
  thrown about, and as it rings down it settles into a figure picked by the note. Each model has its own colour.
- **Bottom:** the four values the knobs change on this page, each with its name, number and a bar. Under them, four
  marks show which page you are on. EDITED appears when there are changes you have not saved. At the right, the
  number of voices sounding and the processor's load.

**Every part at once.** When more than the chosen sound is playing (the sequencer runs, or notes come in on MIDI
channels 2 to 4 or 10), the plate gives way to six strips of sand, one a part: tracks 1 to 4, the kit and the tape track, marked
at the left. Each strip has its sound's colour and its last note's figure, and its sand is thrown about by how loud
that part is now, so you can see who is playing. A few seconds after the others fall quiet, the one plate comes
back. Tap **HOME** to choose: VIEW AUTO (as described), ALL PARTS (always the strips) or ONE SOUND (always the
plate). The tape strip is the sequencer's tape track (the deck MIDI channel 5 plays); the deck on channel 6 has no strip.

At power-on the name is written in sand and shaken into the first sound's figure. Any key or button skips it.

## Controls

| Control | What it does |
|---|---|
| PRESET | Choose a sound, 1 to 80, and after them [your own reels](#your-own-reels), 81 to 88 |
| ALGO | Change this sound's model: STRING, GONG, BOWL, DRUM, KIT, TAPE. In the sequencer's view: choose the track |
| SELECT | Turn the page |
| EDIT | Next page |
| Knobs 1 to 4 | Change the four values on the screen |
| OCT− / OCT+ | Octave down and up (−3 to +2) |
| ARP | The arpeggiator on and off. The button stays lit while it is on |
| FX | Freeze the room: what is in it rings on without end. Press again to let it go. The button stays lit |
| PLAY | Start and stop the sequencer |
| REC | Record what you play into the sequencer. Hold it to clear a track. Held with HOME for two seconds, and again when it asks: the open project is cleared |
| SEQ | The sequencer's view, then the song's: [the sequencer](#the-sequencer) |
| GLO | Held, with the first six white keys: mute tracks |
| HOME | Tapped: the plate shows every part, one sound, or whichever suits. Held, with the first four white keys: open project 1 to 4; with the fifth: the demo song |
| SAVE | Save all 80 sounds and the open project to the FM-1. It lights while there are unsaved changes |
| MASTER | Volume |
| Keys | Notes, from F. How hard you touch is the velocity. Lean on a held key to bow (GONG and BOWL) |

Changes to a sound stay until you switch the FM-1 off. Press SAVE to keep them.

In BLOOM 0.2 the room's freeze was on REC. It moved to FX when REC became the sequencer's.

## Pages and knobs

Every sound has four pages. The first two are the model's own; the last two are the same for every sound. A fifth
page, ARP, belongs to the instrument and not to the sound.

| Model | SOUND 1 | SOUND 2 |
|---|---|---|
| STRING | DECAY, BRIGHT, PLUCK, TENSION | BUZZ, STIFF, BODY, CHORUS |
| GONG | DECAY, BRIGHT, MALLET, BLOOM | INHARM, SIZE, BOW, CHORUS |
| BOWL | DECAY, BRIGHT, MALLET, BOW | BEAT, MATERIAL, ATTACK, CHORUS |
| DRUM | DECAY, OVERTONE, SNAP, FALL | NOISE, COLOUR, N.DECAY, CHORUS |
| KIT | (none) | CHORUS |
| TAPE | REEL, TONE, SPEED, ECHO | HOLD, REVERSE, WOW, ROOM |

| Page | Knobs |
|---|---|
| FRACTURE | ECHO (how much delay), TIME, FRACTURE (how much the repeats break into pitched grains), REGEN (how many repeats) |
| ROOM | ROOM (how much), SIZE, LEVEL (the sound's volume), OCTAVE (the sound's own octave) |
| ARP | MODE (OFF, UP, DOWN, UP DOWN, RANDOM), TEMPO (40 to 240), STEP (1/4, 1/8, 1/8T, 1/16, 1/16T, 1/32), OCTAVES (1 to 3) |

### The arpeggiator

Hold keys and it plays them one at a time, in the order MODE says, over as many octaves as OCTAVES says. It plays the
chosen track's sound, from the FM-1's keys and from MIDI channel 1 alike. The ARP button turns it on as it last was. Its
mode, step and octaves are not saved: it starts at UP, 1/16 when the FM-1 is switched on. Its tempo is the
sequencer's, and follows MIDI clock when there is one.

### STRING

A string whose tension rises as it vibrates.

- **TENSION:** how far a hard pluck goes sharp before it settles.
- **BUZZ:** a bridge that rattles, as on a sitar or tanpura.
- **STIFF:** stiffness, from gut to piano wire.
- **BODY:** how much of a resonant body the bridge stands on.
- **PLUCK:** from a soft thumb to a hard pick.

### GONG

A plate that moves its energy upward after the strike.

- **BLOOM:** how much the sound brightens after the hit. Low values give a bell; high values a tam-tam.
- **INHARM:** how far the overtones are from a harmonic series.
- **SIZE:** small plate to large.
- **BOW:** bowing. Lean on a held key and the gong sings.
- **MALLET:** soft to hard.

### BOWL

Bowls, bars and glass: a few tuned modes.

- **BOW:** how readily pressure on a held key bows it. At 0 it is only struck.
- **BEAT:** the slow beating of a real bowl.
- **MATERIAL:** wood, metal, glass.
- **ATTACK:** how fast a bowed note speaks.

Struck bars stop when you let the key go unless DECAY is high, as a damper would.

### DRUM

One drum.

With DECAY past 70 it is a bass: it sounds for as long as its key is held (or the sustain pedal), then stops.

- **OVERTONE, SNAP, FALL:** the head's tone, the click, and how far the pitch falls.
- **NOISE, COLOUR, N.DECAY:** the noise, how bright it is, and how long it lasts.

### KIT

Twelve drums, one on each note of the octave, in any octave:

| Note | Drum | Note | Drum |
|---|---|---|---|
| C | Kick | F♯ | Closed hat |
| C♯ | Rim | G | Mid tom |
| D | Snare | G♯ | Crash |
| D♯ | Clap | A | High tom |
| E | Shaker | A♯ | Open hat |
| F | Low tom | B | Ride |

The closed hat stops the open one.

### TAPE

Six reels of narration, cut by word, and eight places for reels of your own. Each key from the lowest F (over MIDI, from note 36) is a slice (a
word, on the films); hold it and the tape runs on from there.

- **REEL:** 0 to 5 are the films: STARS, SUMMER, POND, FRIENDS, EARTH, SPRING. 6 to 13 are your own reels, in the order
  the page lists them. A place with no reel says EMPTY and is silent.
- **TONE:** dull to clear.
- **SPEED:** slower and lower, or faster and higher, by semitones.
- **ECHO:** how much of it goes into the delay. It is the FRACTURE page's ECHO, here beside the reel; the delay's TIME,
  FRACTURE and REGEN are on that page.
- **HOLD:** a switch. OFF, the tape runs while the key is held; ON, it plays only the one word.
- **REVERSE:** a switch. ON plays backwards.
- **ROOM:** how much of it goes into the room. It is the ROOM page's ROOM, here with the tape's own.

HOLD and REVERSE say OFF or ON: one click of the knob to the right is ON, one to the left OFF.
- **WOW:** how much the whole instrument's sound wobbles, as on a worn machine.

The films' words are in [SOURCES.md](../samples/SOURCES.md).

### Your own reels

The tape can play sounds you bring: a word, a phrase, a noise. You make them on the [Reels page](https://alextrzyna.github.io/fm1-bloom/reels/) and
load them onto the FM-1 over USB. The page makes the reels, shows what they will sound like and loads them. Nothing
leaves your computer, except what you ask the Internet Archive for.

**The tape is small, and that is part of the sound.** It holds 155,432 bytes of your reels. Recorded as the films are,
that is about thirteen seconds. Worn down to a third of the rate and four bits, about a minute. For every reel you
choose:

- **Rate:** as the films (14.7 kHz, clear with the bright edge gone), half (7.4 kHz, a telephone) or a third (4.9 kHz,
  through a wall). Half the rate takes about three fifths of the tape for the same sound, a third about two fifths.
- **Depth:** 8 bits as the films, 6, 5, or 4 bits (grit in the quiet).

The page shows how much of the tape is used, and plays each reel through the same code the FM-1 runs, so what you hear
there is what the FM-1 plays, before its room and its wow. Lower and grainier is a sound in itself: it is also how more fits.

[A video](https://youtu.be/_W_J7LvF2oY) shows all of it, from finding a sound to playing it in a song.

**Making a reel.** Bring a sound by choosing a file, recording from the microphone, or finding one in the Internet
Archive (only items marked public domain or CC0 are offered). Trim it by dragging its ends, cut it into slices
(by silence, or by hand), name it (ten capitals or digits, which the FM-1's screen shows), and choose its wear. Each
slice is a key on the FM-1, from the lowest F (over MIDI, from note 36). You can keep up to eight reels.

**The places.** Each reel is a sound of its own, after the 80: turn PRESET up past 80 and the next is 81 with your
first reel's name, then 82, as far as 88, in the order the page lists them. They are there only while the reels are.
Each plays its reel as VOICES plays a film. TONE, SPEED, REVERSE, HOLD and WOW work on it, but SAVE keeps sounds 1 to
80 only: a change to a reel's sound lasts until the FM-1 is switched off or the reels are loaded again. Its REEL and
its model are fixed. A program change reaches them too (81 is program 80).

Your reels are also REEL 6 to 13 of every TAPE sound. To keep a reel worn, slow or backwards, turn PRESET to a TAPE
sound (64 to 67), then turn knob 1, which is REEL on its first page, up past the films (the last is SPRING) and the
screen shows each reel's name. SAVE keeps that. A place with no reel says EMPTY and plays nothing. A TAPE sound's REEL setting is what
chooses them, so the sequencer's tape track and MIDI channels 5 and 6 (CC 16) play them too.

**Loading.** Chrome or Edge, with the FM-1 connected by USB, and the sequencer stopped. Press Load onto the FM-1 on the page.

- It is one bank, replaced whole. A load first clears the reels that are on the FM-1, then puts yours there. There is
  no adding one reel to what is there: load them all again.
- The screen says REELS CLEARED, then LOADING REELS with a bar, and then REELS LOADED and how many.
- The FM-1 is quiet while it loads, and its keys, buttons and knobs are ignored.
- If the load is interrupted (the cable is pulled, the page is closed), the FM-1 waits five seconds, says REELS LOAD
  STOPPED and has none of your reels. Everything else is untouched: your projects, your sounds and the films. Load again.
- It will not load while the sequencer plays. Stop it first; the reels already there are kept.
- Reels are kept in flash that BLOOM does not otherwise use. Most of it is where M-VAVE's own firmware keeps its
  presets and settings, and they are still there on an FM-1 that once ran it. A load of more than about 45,000 bytes
  erases them. BLOOM never needs them. If you go back to M-VAVE's firmware, presets you made there may be gone, and
  how it starts with that flash changed has not been tried.

The reels are kept in the FM-1's memory when it is switched off.

**Clearing.** The page's Clear the FM-1's reels button empties all eight places (the screen says REELS CLEARED). The
films stay. Read from the FM-1 brings the reels that are on it into the page. That is what the FM-1 plays, already
worn: the page has no original to keep for them.

**Keeping them.** The page keeps your reels in the browser, each with the sound it was made from, so you can change a
rate or a depth later. Save to a file keeps them anywhere. Sound from the Internet Archive keeps its source: the page
lists where each reel came from and gives you a list to copy for crediting.

Every browser can make reels, try them in the page's emulator and save them. Only Chrome and Edge can load onto the
FM-1 (they have Web MIDI).

## The sequencer

![The sequencer's view: six rows of sixteen steps, the chosen track's sound at the top, tempo, swing, length and level at the bottom](img/screen-seq.png "The sequencer")

BLOOM plays itself: six tracks of steps, looping. Tracks 1 to 4 are four sounds, track 5 is the kit and track 6 is
the tape: its voices, a slice of the reel a note. A pattern is up to 64 sixteenth notes a track, each track with its
own length, and there are six patterns, A to F.

**The first time.** Until something of yours has been saved, BLOOM starts in the demo song with PRESS PLAY on the
screen. Press **PLAY** to hear it. To start your own, hold **HOME** and **REC** for two seconds (the screen says so
while the song plays): you are in project 1, empty. **EDIT** takes you to the sounds; that ends the first time too.

**The demo.** Hold **HOME** and tap the fifth white key, then press PLAY: a whole song, made with nothing but what
this chapter describes. Look through its patterns and its song, change anything; none of it is kept, and it is as
it was the next time you open it. HOME and one of the first four keys takes you back to your own projects.

**Starting over.** Hold **HOME** and **REC** together for two seconds, with the sequencer stopped: the screen asks
CLEAR PROJECT n? HOLD AGAIN. Let go and hold the two again within eight seconds, and the open project is
emptied (every pattern, its locks, the song, the tempo, the tracks' sounds and mix) and saved so. The screen says
PROJECT n CLEARED. There is no undo. The other projects are not touched. In the demo the same hold
does not clear anything: it takes you back to your own project.

**SEQ** opens the sequencer's view, SEQ again shows [the song](#the-sequencer), and EDIT goes back to the sound.
**PLAY** starts and stops from any view.

| In the sequencer's view | What it does |
|---|---|
| ALGO | Choose the track: 1 to 4, the kit, or the tape. The keys, PRESET and the sound's pages follow the track |
| PRESET | The track's sound. On the tape track: one of the TAPE sounds, each a reel of voices |
| White keys | The sixteen steps on the screen. Tap one to put a note there; tap it again to take it away |
| Black keys | On the kit: choose which drum the steps are for (kick, snare, hat, open hat, clap, rim, shaker, three toms, crash) |
| OCT− / OCT+ | The steps shown: 1 to 16, 17 to 32 and so on. The screen is one timeline for all six tracks, as long as the pattern's longest track. A shorter track goes round again inside it, drawn fainter where it repeats, and a key on a repeat is that track's own step. While it plays the screen follows the playhead; press OCT or touch a step and it stays on the sixteen you chose, until you stop |
| Hold a step, turn a knob | That step's NOTE, VELOCITY, LENGTH (in steps, to a quarter) and CHANCE (how often it plays) |
| Hold a step, press EDIT or ENV, turn a knob | A [lock](#the-sequencer): that step's own value of one of the sound's settings (EDIT, and EDIT again for the next four) or of its mix (ENV) |
| Hold a step, turn PRESET | That step plays another sound |
| Knobs 1 to 4 | With no step held: TEMPO, SWING, the track's LENGTH in steps, the track's LEVEL |
| ENV | The knobs become the track's mix: PAN, WIDTH (its notes set apart left and right by pitch), SPACE (how much of it goes to the room) and ECHO (how much goes to the delay). SPACE and ECHO turned below 0 read SOUND: as the track's sound has them. ENV again: the tempo's knobs. Track 1 has no mix of its own (its sound's effects are the instrument's); the kit has PAN and SPACE, the tape PAN, SPACE and ECHO |
| SELECT | The pattern, A to F. While it plays, the new one starts on the bar. Hold GLO as you turn and the pattern you are on is copied to the one you go to |

A tapped step gets the notes you last played on that track, up to four of them: play a chord, open the sequencer,
and each tap puts that chord on a step. On the kit, a step can hold four drums.

**Locks.** A step can play with settings of its own, while the rest of the track keeps its sound: one note that
rings longer, one snare thrown into the room, one step played by a different sound. Hold the step and press
**EDIT**: the four knobs are now the first four settings of the track's sound, for this step only, and the bottom
line reads LOCK STEP and the step's number. Turn one and that value is locked: it turns bright, and the step gets
a dot on its row. The values you have not touched stay dim and show the track's own. EDIT again is the sound's next
settings, and once more is the step's NOTE, VELOCITY, LENGTH and CHANCE again. **ENV** with the step held is its
mix: PAN, SPACE and ECHO. **PRESET** with the step held gives it another sound altogether (any but a kit or a
tape), and the step's other locks then belong to that sound. Let go of the step and the knobs are the tempo's
again.

A lock is heard on the notes that start on its step and on nothing after them. To take one lock off, hold the
step, hold **GLO** and turn its knob (GLO and PRESET for the step's sound). To take all of a step's locks off, hold
it on a lock page and press **OCT−**. Tapping a step away takes its locks with it, clearing a track clears its
locks, and a copied pattern keeps them; changing a step's note or length does not touch them.

What can be locked depends on the track. Tracks 1 to 4: the sound's seven settings and another sound, and from
track 2 the mix (track 1 is the panel's part and has none; a drum sound has no ECHO). The kit: the chosen drum's
seven settings, its PAN and its SPACE, so a step's kick and hat are locked apart. The tape: TONE, SPEED and
REVERSE, and its mix. A track whose own sound is a kit or a tape can lock its mix only. A pattern holds 128 locks
across its six tracks; the bottom line counts them, and LOCKS FULL says when there is no room for one more. Locks
are saved with the project.

The demo song uses them, so you can see and hear each kind: in its groove (pattern B) the rim click walks from
left to right and the bar's last snares go into the room; in the break (pattern E) three notes of the figure are
played by KOTO, the voice is thrown into the delay, and the snare roll sweeps across. Hold a step with a dot
and press EDIT or ENV to see what is locked.

**Recording.** Tap **REC** and the keys are a keyboard again. What you play is written into the pattern on the
nearest step, with its velocity and how long you held it, and stays as the pattern comes round; play again to add
to it. If the sequencer is stopped, your first note starts it and becomes step 1. PLAY, or REC again, ends the
recording. The arpeggiator's notes are recorded too. Hold REC for a second to clear the chosen track.

**Mutes.** Hold **GLO** and tap one of the first six white keys to mute or unmute tracks 1 to 4, the kit and the tape.

**The tape track.** A step's note chooses the slice: the first white key's F is the reel's first slice, and each
key after it the next. With a TAPE sound that plays on (VOICES does), a long step runs through the following slices, so one step can say a
whole sentence.
The track's LEVEL and mix are the deck's. Notes on MIDI channel 5 play the same deck.

**The lights.** PLAY blinks with the beat, and is red while recording. In the sequencer's view the white keys show
the track's steps, and a bright one moves along them as it plays.

**The song.** Press **SEQ** again in the sequencer's view for the song: sixteen slots, played in order. The white
keys (or SELECT) choose a slot. Knob 1 gives it a PATTERN (A to F, or none), knob 2 its REPEATS (1 to 16), knob 3
turns the SONG on: ROUND plays the slots over and over, ONCE stops after the last, OFF loops one pattern as before.
Knob 4 is the tempo. With the song on, PLAY starts at the chosen slot, and each pattern goes round as many times as
its slot says before the next begins; empty slots are skipped. A time round is the pattern's longest track, in whole
bars, so sixteen slots of four-bar patterns repeated sixteen times is over a thousand bars. The bottom line shows
the song's length in bars. While the song plays, the white frame goes with the slot that is playing; choose a slot
yourself and it stays there until you stop. SEQ once more goes back to the steps, which follow the song as it plays, and you can
record and edit while it runs. Each project has its own song.

**Projects.** There are four. A project is its six patterns, its song, each track's sound, length, level and mix, the tempo and
the swing. Hold **HOME** and tap one of the first four white keys to open project 1 to 4; the top of the screen
shows which, before the pattern's letter (2A is project 2, pattern A). The sequencer must be stopped. BLOOM starts
on the project that was open.

**Saving.** A project saves itself: three seconds after you stop, or after your last change while stopped, with no
key held and once the sound has died away (a save stops the sound for a moment, so it waits for silence; a long
gong can keep it waiting several seconds, and notes arriving over MIDI keep it waiting too). SAVE lights while there is something not yet saved, and saves at once when pressed (stop first: BLOOM
does not save while it plays). Opening another project saves the one you leave. Changes to the sounds themselves
are not saved by themselves: they wait for SAVE, as before.

**The tempo** is shared with the arpeggiator. When MIDI clock comes in, both follow it, and MIDI Start and Stop
start and stop the sequencer.

The delay, the room's size and the chorus are track 1's sound's. Tracks 2 to 4 send into the delay as much as their
own sound's ECHO says, and into the room as much as its ROOM says. The kick ducks tracks 2 to 4 a little, as it does
over MIDI.

## The sounds

| Model | Sounds |
|---|---|
| GONG | 1 BOWED GONG, 2 SHIMMER, 3 DARK DRONE, 10 IRON WIND, 11 BLOOM GONG, 12 TAM-TAM, 13 SOFT GONG, 14 THAI GONG, 15 CHINA, 16 BELL PLATE, 17 ANVIL, 18 TEMPLE, 19 SPLASH, 45 CATHEDRAL, 48 STORM |
| BOWL | 4 SING BOWL, 5 GLASS HARP, 6 GLASSCHOIR, 7 BOWED BAR, 8 PLATE BOW, 9 SLOW BOWLS, 33 STRUCKBOWL, 34 VIBES, 35 MARIMBA, 36 GLOCKEN, 37 CRYSTAL, 38 GAMELAN, 39 STEEL PAN, 40 MUSIC BOX, 41 FRACTURED, 42 FROZENLAKE, 44 DRIFT, 63 WARM KEYS |
| STRING | 20 BEND STEEL, 21 SITAR, 22 TANPURA, 23 GONG HARP, 24 KOTO, 25 HARP, 26 PIANO WIRE, 27 KALIMBA, 28 RUBBERBASS, 29 BUZZ BASS, 30 WIRE CLAV, 31 SAROD, 32 TWELVE, 43 RAIN, 46 ECHO HARP, 47 GHOSTS, 51 PICK BASS, 52 UPRIGHT, 53 FRETLESS |
| DRUM | 49 SUB BASS, 50 808 BASS, 55 KICK, 56 SNARE, 57 HAT, 58 TOM, 59 CLAP, 60 COWBELL, 61 ZAP, 62 NOISE HIT |
| KIT | 54 KIT |
| TAPE | 64 VOICES, 65 OLD FILM, 66 BACKWARDS, 67 SLOW TAPE |

Slots 68 to 80 are free for your own. With reels of your own loaded, 81 to 88 are those reels, one each.

## MIDI

BLOOM listens on USB and on the TRS MIDI input, and sends the keys you play to USB.

### Channels

| Channel | Plays |
|---|---|
| 1 | Track 1's sound. A program change chooses it. Its notes play the track chosen on the panel, as the keys do, and are recorded as the keys are |
| 2, 3, 4 | Tracks 2 to 4: three more sounds at once, each chosen by a program change on its channel |
| 10 | The kit |
| 5 | Tape deck 1: each note is a word of the reel (note 36 is the first) |
| 6 | Tape deck 2: one word, played at the key's pitch (note 60 is as recorded) |

Eight resonator voices are shared between channels 1 to 4.

### Controllers on channel 1: the effects

| CC | What |
|---|---|
| 20 | Chorus |
| 21 | Echo amount |
| 22 | Echo time |
| 23 | Fracture |
| 24 | Regen |
| 25 | Room amount |
| 26 | Room size |
| 29 | Tape wow, over the whole output |
| 66 | Freeze the room (64 and above) |
| 80 | Arpeggiator mode: 0 off, 1 up, 2 down, 3 up and down, 4 random |
| 81 | Arpeggiator tempo: 40 plus the value, in beats a minute (40 to 167) |
| 82 | Arpeggiator step: 0 to 5 for 1/4, 1/8, 1/8T, 1/16, 1/16T, 1/32 |
| 83 | Arpeggiator octaves: 1 to 3 |
| 84 | Arpeggiator note length, 10 to 100 percent of a step (100: each note lasts until the next) |

A program change on channel 1 sets these from the new sound, and the wow to none.

### Controllers on any part: channels 1 to 4 and 10

| CC | What |
|---|---|
| 7 | Level |
| 10 | Pan |
| 91 | Room send |
| 94 | Echo send |
| 74 | Filter corner, low to high. At 127 with a low-pass, the filter is off |
| 71 | Filter resonance |
| 75 | Filter kind: below 43 low-pass, below 86 band-pass, above high-pass |
| 76 | Crusher |
| 77 | Drive: the part through an overdriven amplifier, before its filter. Gives a bass growl; about as loud at any setting |
| 30 | Clean: at 64 and above the part's dry sound goes past the tape wow (not channel 1) |
| 64 | Sustain pedal: notes let go under it ring on until it is lifted (not the kit) |
| 85 | Ducking: how far the part steps back each time the kit's kick plays, 0 to 127 (a pumping mix). A softer kick moves it less. Channels 2 to 4 start at 38, about 3 dB; channel 1 at 0 |
| 86 | Ducking time, for every part: how fast they come back, 0 (fast) to 127 (slow); starts at 34 |
| 1 | Bow pressure on every held note of the part (channel pressure and key pressure do the same) |
| 121 | Reset the filter, the crusher, the drive and clean; the bend to none, the pedal up, the ducking as it starts |

Pitch bend is read on channels 1 to 4, and bends notes that are already sounding. Its range is two semitones up and
down; RPN 0 (CC 101 = 0, CC 100 = 0, then CC 6 = semitones) sets it for a part, up to 24. A part playing a DRUM sound bends too (a gliding sub bass). The kit and
the tape decks do not bend.

### Controllers on the tape decks: channels 5 and 6

| CC | What |
|---|---|
| 16 | Reel (a program change does the same) |
| 17 | Speed: 64 is as recorded, a semitone a step |
| 18 | Reverse |
| 19 | One word only |
| 28 | Which word (channel 6) |
| 74 | Tone |
| 7 | Level: 100 is as recorded |
| 10 | Pan |
| 91 | Room send |
| 94 | Echo send |
| 30 | Clean: past the tape wow |

### Not there yet

The delay's time does not follow MIDI clock (the sequencer and the arpeggiator's tempo do). BLOOM does not send
clock. The sequencer's notes are not sent to MIDI out. The tape decks have no sustain pedal.

## Playing a whole track

Because four sounds, the kit and two tape decks play at once, a sequencer can perform an arrangement on one FM-1:
send each part on its own channel over USB.

## Updating and leaving

Install a newer BLOOM, another firmware or M-VAVE's own with the installer, as you installed this one. If the
FM-1 will not start, hold OCT− while switching it on to reach the update mode.
