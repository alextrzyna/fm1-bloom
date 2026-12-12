# BLOOM

**Struck, bowed and blooming resonators, and a tape of old voices, for the M-VAVE FM-1.**

BLOOM replaces the FM-1's FM engine with physical models: strings whose pitch bends with how hard you hit them,
gongs that bloom into brightness after the strike, bowls and bars you bow by leaning on a key, resonant drums, and
a tape deck that plays sliced voices from old films. It all runs through a delay that fractures, a room you can
freeze, and tape wow. There is no FM in it.

[![License: MPL-2.0](https://img.shields.io/badge/license-MPL--2.0-blue.svg)](LICENSE)

**[Install](https://alextrzyna.github.io/fm1-bloom/install/) · [Try it in the browser](https://alextrzyna.github.io/fm1-bloom/emu/) · [Reels](https://alextrzyna.github.io/fm1-bloom/reels/) · [Demo track](docs/demo/bloom-demo.mp3) · [Second demo](docs/demo/bloom-demo-2.mp3) · [Video](https://www.youtube.com/watch?v=eA-KV1zMHdk) · [Manual](app/docs/MANUAL.md) · [MIDI](app/docs/MANUAL.md#midi) · [Releases](https://github.com/alextrzyna/fm1-bloom/releases)**

![BLOOM's screen with four sounds: a bowed gong, a steel string, a glass harp and the tape deck. Each shows sand on a vibrating plate in the sound's own colour.](docs/img/hero.png)

## Listen

[![Listen to the demo: 2 minutes 19, one MIDI stream, every sound made by BLOOM in a single pass](docs/img/listen.png)](https://github.com/alextrzyna/fm1-bloom/raw/main/docs/demo/bloom-demo.mp3)

Every sound in [the track](docs/demo/bloom-demo.mp3) is BLOOM: the lead, bass, plucked figure, pad, drums, the
voices and all the effects, from one MIDI stream with no overdubs. The recording comes from the simulator, which
runs the same firmware code on a computer.

[Watch it on YouTube](https://www.youtube.com/watch?v=eA-KV1zMHdk), with BLOOM's screen moving to the music.

[The sequencer video](https://youtube.com/shorts/ptgQUpz_t0c) shows a pattern being made by hand, with each control lit as it is used, and then
the demo song that comes with BLOOM: six tracks and six patterns, played by the FM-1 alone.

[Your own sounds on the tape](https://youtu.be/_W_J7LvF2oY) follows a sound from the Internet Archive to a song: a
search on the Reels page finds a film of 1950, a passage is cut into slices, three are kept and loaded onto the FM-1,
and there they are sound 81, a key a slice, and steps on the sequencer's tape track. The music under it is BLOOM,
and its voice is the reel being made.

[Another video](https://youtube.com/shorts/9cYPNDdh0mE) shows the screen with every part at once: strips of sand, one a part,
each moved by how loud its part is.

[A second track](docs/demo/bloom-demo-2.mp3) (1 minute 45) shows what version 0.2 added: the lead is played with
pitch bend, the plucked figure is the FM-1's own arpeggiator with its filter moving, the bass is a driven sub
bass, the pad pumps under the kick, and the sustain pedal makes the wash in the break. It ends with a tape stop
made of pitch bend. It is one MIDI stream again, recorded from the simulator.

## What it is

| Model | What it does | Play it |
|---|---|---|
| **STRING** | A string that goes sharp when struck hard and settles, with a bridge that buzzes (sitar, tanpura) and a body. Harps, kotos, basses, a clav. | Velocity bends the pitch and brightens the pluck |
| **GONG** | A plate whose energy moves up into its high modes after the strike, so it blooms. Tam-tams, bell plates, a cathedral. | Hit soft for a tone, hard for the bloom; lean on a key to bow it |
| **BOWL** | Bowls, bars and glass: a few tuned modes, struck or bowed. Singing bowls, glass harp, vibes, marimba, music box. | Lean on a held key and the bow takes over |
| **DRUM** | One resonant drum voice with a pitch fall and noise: kicks, snares, 808 bass, zaps. | Velocity; a long one is a bass that stops with its key |
| **KIT** | Twelve drums across the octave, one per note. | Any octave: C kick, D snare, F♯ hat, G♯ crash |
| **TAPE** | Six reels of narration from public-domain films, cut by word, and eight places for reels of your own. Each key is a word; hold it and the tape runs on. Speed, reverse, tone and wow. | Keys pick the word |

- **67 sounds** in 80 slots, all editable and saved to the FM-1.
- **Eight resonator voices, ten drum voices and four tape voices**, shared between the two cores of the FM-1's
  processor.
- **Velocity and pressure from the FM-1's own keys.** Pressure is the bow.
- **Fracture delay:** a tempo delay whose repeats can break into pitched grains.
- **A room** from small to very large, with a freeze on the FX button.
- **Your own reels:** a web page, [Reels](https://alextrzyna.github.io/fm1-bloom/reels/), takes a sound from a file, the
  microphone or the Internet Archive, trims it, cuts it into slices and lets you wear it down as you choose (a third
  of the rate and four bits are allowed): the tape holds about 13 seconds at the films' quality and up to about a
  minute at its most worn. You hear it as the FM-1 will, and load it onto the FM-1 over USB from Chrome or Edge. See
  [the manual](app/docs/MANUAL.md) and [the file format](app/docs/REELS-FORMAT.md).
- **Tape wow** over the whole output, for the sound of an old machine.
- **A screen that shows the sound:** sand on a vibrating plate (Chladni's figures), thrown about while a note
  sounds and settling on the lines as it rings down. Each model has its own colour and pattern. When more than
  one part plays, the plate becomes six strips, one a part, so you can see who is playing (HOME chooses).
- **A sequencer:** six tracks (four sounds, the kit and the tape's voices) of up to 64 steps, six patterns a project chained
  into a song, four projects that save themselves, and a demo song built in (hold HOME, tap the fifth white key, PLAY). A new FM-1 starts in it: press PLAY. Each track has its own pan, width, room and echo, and any step can have its own sound: hold it and turn a knob to lock a setting to that step, or turn PRESET to give it another sound. Tap steps on the white keys or record what you play; PLAY, REC and SEQ work as they do on
  the FM-1's other grooveboxes. It follows MIDI clock.
- **An arpeggiator** on the ARP button: up, down, up and down or random, over one to three octaves.
- **Pitch bend and sustain pedal** over MIDI, on every part. Bend moves notes that are already sounding.
- **Multitimbral over MIDI:** four parts, the kit and two tape decks at once, each with its own level, pan, room
  and delay sends, filter, crusher, drive and ducking under the kick. One FM-1 plays a whole arrangement.
- **USB audio** both ways, and USB MIDI in and out.
- **A screen reader** says what is on the screen.

![The boot: grains of sand gather into the name, stand, and are shaken into the first sound's figure](docs/img/boot.png)

## Installing

You install BLOOM at your own risk: it is custom firmware. The installer can put M-VAVE's own firmware back.

1. Open the [installer](https://alextrzyna.github.io/fm1-bloom/install/) in Chrome or Edge on a computer.
2. Connect the FM-1 with a USB data cable and switch it on.
3. Press Install and leave it connected until it says it is done.

Or from the command line, with a package from [Releases](https://github.com/alextrzyna/fm1-bloom/releases):

    python3 base/tools/fm1_install.py bloom-X.Y.fwsc

BLOOM keeps its sounds in its own area of the FM-1's memory. Sounds and songs saved by another firmware are not
read by BLOOM; back them up with that firmware's own tools before you install.

If the FM-1 will not start, hold OCT− while switching it on to reach the update mode, then install again.

## Controls

| Control | What it does |
|---|---|
| PRESET | Choose a sound (1 to 80) |
| ALGO | Change the sound's model (STRING, GONG, BOWL, DRUM, KIT, TAPE) |
| SELECT, or EDIT | Turn the page: SOUND 1, SOUND 2, FRACTURE, ROOM, ARP |
| Knobs 1 to 4 | The four values named on the screen |
| OCT− / OCT+ | Octave |
| ARP | The arpeggiator on and off (its page: mode, tempo, step, octaves) |
| FX | Freeze the room, and let it go |
| SEQ, PLAY, REC | The sequencer: its view (steps on the white keys, ALGO chooses the track), start and stop, record |
| SAVE | Save all sounds to the FM-1 (it lights while there are unsaved changes) |
| MASTER | Volume |
| Keys | Notes, with velocity; lean on a held key to bow |

The [manual](app/docs/MANUAL.md) has every knob of every model, the sound list and the MIDI implementation.

## Limits to know about

- The sequencer's notes are not sent to MIDI out. A lock lasts its own step: there is no glide between locked values yet.
- The delay's time does not follow MIDI clock, and BLOOM does not send clock.
- The per-part filter, crusher, drive, ducking and sends are reached over MIDI only; the panel edits one sound.
- No Bluetooth MIDI in this build.
- A few sounds are imperfect: THAI GONG rings mostly at its fifth, and BEND STEEL goes sharp on hard high notes.
- Only tested on one FM-1 so far. Tell me what yours does.

## Roadmap

- The sequencer: MIDI out, and locks that glide.
- MIDI clock for the delay's time, and clock out.
- The per-part filter, crusher, drive, ducking and sends on the panel.

## Building and testing

    git clone --recursive https://github.com/alextrzyna/fm1-bloom
    cd fm1-bloom
    ./build.sh --host            # the simulator: app/build/host/bloom_host
    sh tests/run_tests.sh        # the engine's tests, then the whole firmware in the simulator
    ./build.sh                   # the package: app/build/bloom.fwsc (JieLi toolchain: see base/README.md)

The simulator plays a script of MIDI and writes the sound and the screen to files, so you can work on BLOOM without
an FM-1:

    python3 app/tools/demo.py --script /tmp/demo.txt
    app/build/host/bloom_host /tmp/demo.txt /tmp/out      # /tmp/out/demo.wav

The site (the installer, the emulator, the manual and the Reels page) is built by BLOOM's own script, not the
platform's `base/tools/publish_site.sh`, which leaves the Reels page out:

    sh app/tools/make_site.sh PKG VERSION OUT_DIR          # the site in OUT_DIR, with reels/ (PKG: a release package)
    sh app/tools/publish_site.sh VERSION [PACKAGE]         # builds it and pushes it to gh-pages

Outside `run_tests.sh`, each with its use in its own header:

    sh app/tests/same_renders.sh main                      # every render of the suite the same as main's
    sh app/tests/reels_page.sh PLAYWRIGHT_DIR SHOTS_DIR    # the Reels page in a browser (Playwright; Web MIDI faked)
    sh app/tools/build_reels.sh                            # the Reels page's preview, web/reels/tape.wasm (Emscripten)
    cc -O2 -ffp-contract=off -Ibase/include -Iapp/dsp app/tests/tape_bench.c app/dsp/tape.c -lm -o app/build/host/tape_bench
                                                           # what TAPE's render costs on this computer (a time)
    node PLAYWRIGHT_DIR/words_trial.mjs DIR SAMPLES_DIR    # the cut-by-words trial (copied there first; see its header)

| Where | What |
|---|---|
| `app/app.c` | The instrument: keys, knobs, screen, MIDI |
| `app/dsp/res.c` | The resonators: strings, gongs, bowls, drums |
| `app/dsp/fx.c` | Chorus, fracture delay, room, tape |
| `app/dsp/tape.c` | The tape deck |
| `app/samples/` | The reels and [where they come from](app/samples/SOURCES.md); `tools/reels.py` packs the films; the [Reels page](app/web/reels/index.html) makes your own |
| `app/tools/presets.py` | The sounds |
| `app/tools/partials.py`, `tuning_audit.py` | What each sound really sounds, against the key pressed |
| `base/` | [fm1-base](https://github.com/charlesvestal/fm1-base), the platform, as a submodule |

## Credits

- Built on [fm1-base](https://github.com/charlesvestal/fm1-base) by Charles Vestal and
  [felucca-bsp](https://github.com/hugelton/felucca-bsp), which come from
  [Felucca](https://github.com/hugelton/Felucca) by Leo Kuroshita (Hügelton Instruments). They made custom firmware
  for the FM-1 possible.
- The voices are narration from public-domain educational films in the
  [Prelinger Archives](https://archive.org/details/prelinger), listed in [SOURCES.md](app/samples/SOURCES.md).
- The models come from published research: the tension-modulated string (Tolonen, Välimäki and Karjalainen, 2000),
  passive nonlinear filters for gongs and cymbals (Pierce and Van Duyne, 1997), and banded waveguides for bowed
  bars and bowls (Essl and Cook, 1999). The screen draws Chladni's figures.
- The screen font is Barlow (SIL Open Font License), from fm1-base.

## AI-assisted development

BLOOM was built with AI agents (Claude) writing most of the code, tests and documents under my direction. I chose
what to build, listened to every round of sounds and the demo track, and decided what stayed.

## License

[MPL-2.0](LICENSE), like fm1-base. The voice samples are public domain. The demo track is my own.

M-VAVE and FM-1 are trademarks of their owners. BLOOM is not affiliated with or endorsed by M-VAVE.
