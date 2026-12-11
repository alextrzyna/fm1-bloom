# Changelog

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
