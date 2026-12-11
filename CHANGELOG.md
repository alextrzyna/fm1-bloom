# Changelog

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
