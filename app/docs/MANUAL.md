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

At power-on the name is written in sand and shaken into the first sound's figure. Any key or button skips it.

## Controls

| Control | What it does |
|---|---|
| PRESET | Choose a sound, 1 to 80 |
| ALGO | Change this sound's model: STRING, GONG, BOWL, DRUM, KIT, TAPE |
| SELECT | Turn the page |
| EDIT | Next page |
| Knobs 1 to 4 | Change the four values on the screen |
| OCT− / OCT+ | Octave down and up (−3 to +2). Sounding notes stop |
| ARP | The arpeggiator on and off. The button stays lit while it is on |
| REC | Freeze the room: what is in it rings on without end. Press again to let it go. The button stays lit |
| SAVE | Save all 80 sounds to the FM-1. It lights while there are unsaved changes |
| MASTER | Volume |
| Keys | Notes, from F. How hard you touch is the velocity. Lean on a held key to bow (GONG and BOWL) |

Changes to a sound stay until you switch the FM-1 off. Press SAVE to keep them.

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
| TAPE | REEL, TONE, SPEED, REVERSE | HOLD, WOW |

| Page | Knobs |
|---|---|
| FRACTURE | ECHO (how much delay), TIME, FRACTURE (how much the repeats break into pitched grains), REGEN (how many repeats) |
| ROOM | ROOM (how much), SIZE, LEVEL (the sound's volume), OCTAVE (the sound's own octave) |
| ARP | MODE (OFF, UP, DOWN, UP DOWN, RANDOM), TEMPO (40 to 240), STEP (1/4, 1/8, 1/8T, 1/16, 1/16T, 1/32), OCTAVES (1 to 3) |

### The arpeggiator

Hold keys and it plays them one at a time, in the order MODE says, over as many octaves as OCTAVES says. It plays the
panel's sound, from the FM-1's keys and from MIDI channel 1 alike. The ARP button turns it on as it last was. Its
settings are not saved with the sounds: it starts at UP, 120, 1/16 when the FM-1 is switched on. It keeps its own
tempo; MIDI clock is not followed.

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

Six reels of narration, cut by word. Each key from the lowest F is a word; hold it and the tape runs on from there.

- **REEL:** STARS, SUMMER, POND, FRIENDS, EARTH, SPRING.
- **TONE:** dull to clear.
- **SPEED:** slower and lower, or faster and higher, by semitones.
- **REVERSE:** play backwards.
- **HOLD:** off, the tape runs while the key is held; on, it plays only the one word.
- **WOW:** how much the whole instrument's sound wobbles, as on a worn machine.

The words are in [SOURCES.md](../samples/SOURCES.md), with how to put in your own.

## The sounds

| Model | Sounds |
|---|---|
| GONG | 1 BOWED GONG, 2 SHIMMER, 3 DARK DRONE, 10 IRON WIND, 11 BLOOM GONG, 12 TAM-TAM, 13 SOFT GONG, 14 THAI GONG, 15 CHINA, 16 BELL PLATE, 17 ANVIL, 18 TEMPLE, 19 SPLASH, 45 CATHEDRAL, 48 STORM |
| BOWL | 4 SING BOWL, 5 GLASS HARP, 6 GLASSCHOIR, 7 BOWED BAR, 8 PLATE BOW, 9 SLOW BOWLS, 33 STRUCKBOWL, 34 VIBES, 35 MARIMBA, 36 GLOCKEN, 37 CRYSTAL, 38 GAMELAN, 39 STEEL PAN, 40 MUSIC BOX, 41 FRACTURED, 42 FROZENLAKE, 44 DRIFT, 63 WARM KEYS |
| STRING | 20 BEND STEEL, 21 SITAR, 22 TANPURA, 23 GONG HARP, 24 KOTO, 25 HARP, 26 PIANO WIRE, 27 KALIMBA, 28 RUBBERBASS, 29 BUZZ BASS, 30 WIRE CLAV, 31 SAROD, 32 TWELVE, 43 RAIN, 46 ECHO HARP, 47 GHOSTS, 51 PICK BASS, 52 UPRIGHT, 53 FRETLESS |
| DRUM | 49 SUB BASS, 50 808 BASS, 55 KICK, 56 SNARE, 57 HAT, 58 TOM, 59 CLAP, 60 COWBELL, 61 ZAP, 62 NOISE HIT |
| KIT | 54 KIT |
| TAPE | 64 VOICES, 65 OLD FILM, 66 BACKWARDS, 67 SLOW TAPE |

Slots 68 to 80 are free for your own.

## MIDI

BLOOM listens on USB and on the TRS MIDI input, and sends the keys you play to USB.

### Channels

| Channel | Plays |
|---|---|
| 1 | The panel's sound. A program change chooses it, as PRESET does |
| 2, 3, 4 | Three more sounds at once, each chosen by a program change on its channel |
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

MIDI clock is not read: the arpeggiator and the delay do not follow it. The tape decks have no sustain pedal.

## Playing a whole track

Because four sounds, the kit and two tape decks play at once, a sequencer can perform an arrangement on one FM-1:
send each part on its own channel over USB.

## Updating and leaving

Install a newer BLOOM, another firmware or M-VAVE's own with the installer, as you installed this one. If the
FM-1 will not start, hold OCT− while switching it on to reach the update mode.
