# BLOOM

BLOOM turns the M-VAVE FM-1 into an instrument of resonators. Strings go sharp when you hit them hard and settle.
Gongs bloom into brightness after the strike. Bowls, bars and glass sing when you lean on a key to bow them. A tape
deck plays voices from old films, a word a key. It all runs through a delay that fractures, a room you can freeze
and the wobble of an old tape machine. There is no FM in it.

![BLOOM's screen with four sounds: a bowed gong, a steel string, a glass harp and the tape deck, each as sand on a vibrating plate in its own colour](img/hero.png "Four of BLOOM's sounds on the FM-1's screen")

[Listen to the demo](img/bloom-demo.mp3): two minutes of music from one MIDI stream, every sound made by BLOOM in
a single pass, with no overdubs. Or [watch it on YouTube](https://www.youtube.com/watch?v=eA-KV1zMHdk), with BLOOM's screen moving to the music.

[A second track](img/bloom-demo-2.mp3) shows what version 0.2 added: pitch bend on the lead, the FM-1's own
arpeggiator, a driven bass, a pad that pumps under the kick, and the sustain pedal.

[The sequencer video](https://youtube.com/shorts/ptgQUpz_t0c) shows what version 0.5 added, and the sequencer start to finish: a pattern made by
hand, then the demo song that comes with BLOOM (hold HOME, tap the fifth white key, press PLAY). The first time you
start BLOOM it opens that song for you: press PLAY.

[Another video](https://youtube.com/shorts/9cYPNDdh0mE) shows what version 0.4 added: when more than one part plays, the screen
becomes strips of sand, one a part, each moved by how loud its part is.

The sequencer has six tracks of steps (four sounds, the kit and the tape's voices), tapped on the white keys or recorded
as you play, six patterns chained into a song, a mix for every track, locks (a step with its own sound settings, or another sound altogether), and four projects that save themselves. PLAY, REC and SEQ do what
they do on the FM-1's other grooveboxes.

This is version {{VERSION}}. You install it at your own risk, and the installer can put M-VAVE's own firmware back.

- [Install](install/) it from Chrome or Edge, with the FM-1 connected by USB.
- [Try it in the browser](emu/). It runs the same code as the FM-1, with sound.
- Make [reels of your own](reels/) for the tape: a word, a phrase or a noise a key, trimmed, sliced and worn as you
  choose, heard as the FM-1 will play them, and loaded onto the FM-1 from Chrome or Edge. The tape is small (about
  13 seconds at the films' quality, up to about a minute worn down to a third of the rate and four bits), and the
  wear is part of the sound.
- The [Manual](manual/) explains the screen, the controls, every sound and MIDI.
- [Download {{PKG}}](firmware/{{PKG}}) to use the command-line installer: `python3 base/tools/fm1_install.py {{PKG}}`.
- The [Source](https://github.com/alextrzyna/fm1-bloom) is under MPL-2.0. It's built on fm1-base and felucca-bsp,
  which come from Felucca by Leo Kuroshita, Hügelton Instruments. The voices are from public-domain films in the
  Prelinger Archives.

M-VAVE and FM-1 are trademarks of their owners. BLOOM is not affiliated with M-VAVE.
