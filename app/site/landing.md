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

[A newer video](https://youtube.com/shorts/9cYPNDdh0mE) shows what version 0.4 added: when more than one part plays, the screen
becomes five strips of sand, one for each of the four sounds and the kit, each moved by how loud its part is.

Version 0.3 added a sequencer: five tracks of steps (four sounds and the kit), tapped on the white keys or recorded
as you play, four patterns chained into a song, and four projects that save themselves. PLAY, REC and SEQ do what
they do on the FM-1's other grooveboxes.

This is version {{VERSION}}. You install it at your own risk, and the installer can put M-VAVE's own firmware back.

- [Install](install/) it from Chrome or Edge, with the FM-1 connected by USB.
- [Try it in the browser](emu/). It runs the same code as the FM-1, with sound.
- The [Manual](manual/) explains the screen, the controls, every sound and MIDI.
- [Download {{PKG}}](firmware/{{PKG}}) to use the command-line installer: `python3 base/tools/fm1_install.py {{PKG}}`.
- The [Source](https://github.com/alextrzyna/fm1-bloom) is under MPL-2.0. It's built on fm1-base and felucca-bsp,
  which come from Felucca by Leo Kuroshita, Hügelton Instruments. The voices are from public-domain films in the
  Prelinger Archives.

M-VAVE and FM-1 are trademarks of their owners. BLOOM is not affiliated with M-VAVE.
