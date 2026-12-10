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

To use your own: put WAVs in this folder, list them in `reels.json` (`"slices": "auto"` cuts at pauses), run
`tools/reels.py`, rebuild. About 27 seconds fit beside the firmware.
