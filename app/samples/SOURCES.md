# Where TAPE's voices come from

Short phrases cut from four educational films in the Prelinger Archives (archive.org), each marked there as public
domain (`licenseurl`: creativecommons.org/licenses/publicdomain). Narration only. Cut by word with a local speech
recogniser's timings, then packed by `tools/reels.py` into `reels.inc` (8-bit mu-law, 14.7 kHz).

| Reel | Words | Film | archive.org item |
|---|---|---|---|
| STARS | "Boy, just look at those stars. You almost feel as if you could touch them." | Why Study Science? (1955) | `WhyStudy1955_2` |
| SUMMER | "It seems like the summer just started." / "the end of the summer came." | Why Study Science? (1955) / A Child Went Forth (1942) | `WhyStudy1955_2`, `ChildWen1942` |
| POND | "Then the whole pond seems to burst into song." / "Now you see him, now you don't." | Spring Comes to a Pond (1952) | `SpringCo1952` |
| FRIENDS | "There was a goat called Buttons. All these animals became their friends." | A Child Went Forth (1942) | `ChildWen1942` |
| EARTH | "It's time for you to visit your mother earth." | The Adventures of Junior Raindrop (1948, US Forest Service) | `Adventur1948` |
| SPRING | "Another year, another spring, and spring is the beginning of many things." | Spring Comes to a Pond (1952) | `SpringCo1952` |

To put your own in the firmware: put WAVs in this folder, list them in `reels.json` (`"slices": "auto"` cuts at pauses),
run `tools/reels.py`, rebuild. About 27 seconds fit beside the firmware.

To use your own without rebuilding, make them on the Reels page and load them onto the FM-1 (see the manual's "Your own
reels"); they take REEL 6 to 13.

## Where a player's own reels come from

A player's reels are their own and are not part of this repository. When a sound comes from the
Internet Archive the page offers only items marked public domain or CC0 there (`licenseurl`), keeps each reel's source
(the item's title, its archive.org address and the licence it is marked with) and gives a list to copy for crediting what
is loaded. A sound from a file or the microphone has no source to list. Nothing is sent to archive.org except the
words searched for and the names of the items opened.
