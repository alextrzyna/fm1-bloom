# Changelog

## 0.7

[The video](https://youtu.be/_W_J7LvF2oY): a sound from the Internet Archive, cut, loaded and played in a song.

- **Your own reels.** The tape has eight places for reels you make on the new Reels page: a sound from a file, the
  microphone or the Internet Archive (public domain or CC0 only), trimmed, cut into slices by silence or by hand, and
  worn as you choose: the films' rate, half or a third, and 8, 6, 5 or 4 bits. The page plays them through the
  FM-1's own code, keeps them in the browser, saves them to a file and loads them onto the FM-1 over USB (Chrome or
  Edge). The tape holds 155,432 bytes of them: about 13 seconds at the films' quality, up to about a minute at a third
  of the rate and four bits.
- **One bank, replaced whole.** A load clears the reels on the FM-1 (REELS CLEARED), is quiet while it runs
  (LOADING REELS; keys are ignored), then says REELS LOADED and how many. An interrupted load leaves none (REELS LOAD
  STOPPED after five seconds) and touches nothing else: projects, sounds and the films stay. It is refused while the
  sequencer plays; the old reels are kept.
- **Reels are sounds of their own.** With reels loaded, PRESET goes on past 80: sound 81 is your first reel, by its
  name, as far as 88. Each plays its reel as VOICES plays a film. TONE, SPEED, REVERSE, HOLD and WOW work on it
  until the FM-1 is switched off; SAVE keeps sounds 1 to 80 only. On the sequencer's tape track PRESET finds them
  after the TAPE sounds, and a MIDI program change reaches them.
- **The tape's knobs:** REEL, TONE, SPEED, ECHO on the first page; HOLD, REVERSE, WOW, ROOM on the second. ECHO and
  ROOM are the delay's and the room's amounts, here beside the reel. HOLD and REVERSE are switches: one click, OFF or
  ON. (REVERSE was a knob on the first page.)
- **On the page:** Cut by silence measures the recording's own noise and cuts above it, so an old film with a loud
  floor is still cut at its pauses. Each slice has a tick: leave out the ones you do not want and the reel is the
  kept ones end to end. A reel longer than the whole tape can still be heard, plainly, while you cut it down. The
  steps to play a reel on the FM-1 are beside the Load button, and the tape's panel scrolls in a short window.
- A reel's name longer than six letters is drawn smaller on the FM-1's screen, so it does not run into TONE's value.
- The site's Reels page loads its scripts by addresses that carry the version, so a browser cannot mix a kept script
  of the last release with this one's.
- **Going back to 0.6:** a project saved with a track on a reel's sound (81 to 88) opens in 0.6 with that track on
  sound 1 to 8 instead. Nothing else in it changes.
- **REEL past the films** (6 and up) now names the eight places, 6 to 13, and 14 and up go round again. An empty place
  says EMPTY and is silent. A device that never loads reels plays the films as before. (REEL 6 to 99 used to repeat the films.)
- **Clearing a project asks first.** HOME and REC held for two seconds now says CLEAR PROJECT n? HOLD AGAIN, and
  only a second hold within eight seconds clears it. Leaving the demo with the same hold is as it was.
- **0.5 and locks:** a project that 0.5 opens and saves again loses its locks (0.5 does not know them). Its steps
  and everything else are kept.
- The tape's REVERSE lock flips with one detent (it took up to fifty).
- A step that plays another sound starts its SPACE lock from the track's room send, which is what it plays with.
- A step's other sound is not counted or dotted while the track plays a kit or a tape sound, which ignores it.
- Under the hood: the lock list is written in an order the compiler must keep, a project's lock counts are loaded
  after their records, and clearing a step takes its locks from the pattern the step is in.

## 0.6 (beta)

- **Locks.** A step can have its own sound. Hold a step and press EDIT: the knobs are the sound's settings for that
  step alone (EDIT again: the next four). ENV with the step held: its PAN, SPACE and ECHO. PRESET with the step
  held: another sound for that step. A locked value is bright, a locked step has a dot, and the bottom line counts
  the pattern's locks (128 a pattern). GLO and the knob takes a lock off; OCT− on a lock page takes all of the
  step's. On the kit a lock is one drum's; on the tape a step can lock TONE, SPEED and REVERSE. See the manual's
  sequencer chapter.
- **The first time,** BLOOM starts in the demo song with PRESS PLAY on the screen, then shows the way to a project
  of your own (HOME and REC held). Once you have left the demo it starts where you left off, as before.
- **Clear a project:** hold HOME and REC for two seconds, stopped. The open project is emptied and saved so.
- **The demo song uses locks,** a few of each kind: look for the dots on its steps.
- Projects saved by 0.3 to 0.5 open as they were, with no locks. In the simulator 0.5 opens a project this version
  has saved, without its locks; that has not been tried on an FM-1.
- **Smaller and lighter.** The reels are packed without loss and the demo song is packed: 124 KB of flash and 57 KB
  of memory are free for what comes next. The sound is the same, sample for sample.

## 0.5 (beta)

- **A tape track.** The sequencer has a sixth track: the tape's voices. A step plays a slice of the reel (a held
  note plays on through it), PRESET on that track chooses among the TAPE sounds, and it has a strip in the
  every-part view. It is the same deck MIDI channel 5 plays.
- **Six patterns a project,** A to F (there were four).
- **A mix for every track.** In the sequencer's view ENV turns the four knobs into the chosen track's PAN, WIDTH,
  SPACE (how much goes to the room) and ECHO (how much goes to the delay). ENV again gives the tempo's knobs back.
  It is saved with the project.
- **A demo song.** Hold HOME and tap the fifth white key, then PLAY: a whole song, six patterns chained, made with
  nothing but the sequencer. It lives in the firmware; change it as you like, nothing of it is kept, and your four
  projects are untouched.
- **The screen keeps up with what plays.** The steps' view is one timeline for all six tracks, as long as the
  longest: a shorter track is drawn going round again, fainter, and the playhead is one column. It follows the
  playhead through a longer pattern, until you touch a step or OCT. In the song's view the frame follows the slot that plays, until
  you choose a slot.
- **Fixed:** going from the sequencer's view back to the strips left marks between them.
- Projects saved by 0.3 to 0.4.1 open as they were, with an empty tape track and two more empty patterns. An older
  BLOOM cannot read a project this one has saved: installing an older version again shows those projects empty.

## 0.4.1 (beta)

- **Fixed: clicks while playing over MIDI.** Since 0.3 a program change on MIDI channel 1 made the project save
  itself three seconds later, and a save stops the sound for about 14 ms. The project now saves itself only into
  silence (the sequencer stopped, no key held, the sound died away), and a program change from MIDI no longer asks
  for a save.

## 0.4 (beta)

- **Every part on the screen.** When the sequencer plays or MIDI drives more than one part, the plate becomes five
  strips of sand, one for each track and the kit, each moved by how loud its part is. HOME tapped chooses: auto,
  always every part, or always the one sound.
- The load report (MIDI CC 119) has a fourth figure: strips of the plate drawn in the last second.

## 0.3 (beta)

- **A sequencer.** Five tracks (the four parts and the kit) of up to 64 steps, each track its own length; four
  patterns. SEQ opens its view: the white keys are the steps, ALGO chooses the track, the black keys choose the
  kit's drum, a held step and a knob set its note, velocity, length and chance. REC records what is played, to the
  nearest step. PLAY starts and stops. GLO with the white keys mutes tracks. Tempo, swing, each track's length and
  level are on the knobs. Steps start on their exact sample.
- **A song** a project: sixteen slots, each a pattern and how many times it goes round, played round or once
  (SEQ a second time shows it).
- **Four projects**, each its four patterns, its tracks' sounds, lengths and levels, its tempo and swing: HOME with
  the first four white keys. A project saves itself three seconds after it stops or was last changed; the sounds
  still wait for SAVE.
- MIDI clock, Start and Stop are followed by the sequencer; the arpeggiator's tempo follows the clock too.
- The panel reaches all four parts: the keys, PRESET and the sound's pages go to the track chosen.
- **Fixed:** the screen reader was never told anything. It now hears every message, the sound, page or track when
  it changes, a knob's value as it turns, and the whole screen when it asks.
- **Changed:** the room's freeze is on FX (it was on REC). Channel 1's notes play the track chosen on the panel
  (track 1 unless you change it). Changing the octave no longer stops sounding notes.

## 0.2 (beta)

Playing:

- Pitch bend on channels 1 to 4, on sounding notes too; two semitones, or what RPN 0 sets (up to 24).
- Sustain pedal (CC 64) on every part.
- An arpeggiator for the panel's sound: the ARP button, and a fifth page with mode, tempo, step and octaves.
  Over MIDI: CC 80 to 84 on channel 1 (mode, tempo, step, octaves, note length).
- A long DRUM sound played from the keys (808 BASS, SUB BASS: DECAY past 70) stops when its key is let go, and
  rings on under the sustain pedal: a bass line of them is notes, not one boom. Shorter drums ring out as before.

Mixing, over MIDI:

- Drive: each part has an overdrive before its filter (CC 77), for a bass's edge.
- Ducking: each part can step back under the kit's kick (CC 85 depth, CC 86 time), for a pumping mix. A softer
  kick moves the parts less.

Fixed:

- The string basses (RUBBERBASS, BUZZ BASS, PICK BASS, UPRIGHT, FRETLESS) had almost no low end: at a low E, 6% of
  their sound was below 100 Hz. The pluck now widens with the string for low notes (about 40% below 100 Hz), and
  their levels are rebalanced. A hard pick keeps its narrow pluck, so PICK BASS has harmonics up to 2 kHz over
  its low end.
- Eight gong notes struck at once overran the audio (a click). The gong's tuning search is now done once.

A second demo track, made with these: `docs/demo/bloom-demo-2.mp3`.

## 0.1.1 (beta)

- A new identity, `FM-1_2566`: the first one was already another firmware's on The Firmware Hub. Nothing else changed.

## 0.1 (beta)

The first public version.

- Six models: STRING, GONG, BOWL, DRUM, KIT and TAPE, with 67 sounds.
- Fracture delay, room with freeze, chorus and tape wow.
- Four parts, the kit and two tape decks over MIDI, each with level, pan, sends, filter and crusher.
- The plate screen and the sand boot.
