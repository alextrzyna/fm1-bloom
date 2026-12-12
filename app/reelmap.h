/* SPDX-License-Identifier: MPL-2.0 */
/* Where the reel bank's logical bytes lie in flash (docs/REELS-FORMAT.md): W1 whole, then W3 if it joins, then W2
 * and W0 with bytes 0xF00..0xF07 of every sector skipped. A run is a stretch that is one piece of flash; a block, a
 * table, never crosses a run's end. Arithmetic only: the firmware and a test on the computer both read it. */
#pragma once
#include <stdint.h>

#ifndef REEL_W3
#define REEL_W3 0                  /* 1 once a dump of a used device shows 0xDE000..0xDFFFF free */
#endif
#define REEL_BASE 0x97000u         /* W1's first byte: the header's (its sector erased is no bank) */
#define REEL_HEAD 720u             /* the header's bytes, the bank's first: written last */
#define REEL_W1_N 45056u           /* 0x97000..0xA1FFF */
#define REEL_W3_N (REEL_W3 ? 8192u : 0u)
#define REEL_SECTOR 4088u          /* what a W2 or W0 sector holds of ours: 4096 less the eight bytes */
#define REEL_HOLE 0xF00u
#define REEL_ROOM (REEL_W1_N + REEL_W3_N + 27u * REEL_SECTOR)   /* 155,432 (163,624 with W3) */

/* the bytes of a window of whole sectors, holes skipped: the run's first byte is either a window's start or just
 * past a hole, its last byte the one before the next hole or the window's end */
static inline void reel_holed(uint32_t x, uint32_t base, uint32_t sectors, uint32_t *off, uint32_t *left)
{
    const uint32_t s = x / REEL_SECTOR, r = x % REEL_SECTOR;
    if (r < REEL_HOLE) {
        *off = base + s * 4096u + r;
        *left = REEL_HOLE - r;
    } else {
        *off = base + s * 4096u + r + 8u;
        *left = REEL_SECTOR - r + (s + 1u < sectors ? REEL_HOLE : 0u);
    }
}

/* logical byte -> its flash offset and the bytes left in its run from there; -1 past the room */
static inline int reel_flash(uint32_t logical, uint32_t *off, uint32_t *left)
{
    uint32_t x = logical;
    if (x < REEL_W1_N) {
        *off = REEL_BASE + x;
        *left = REEL_W1_N - x;
        return 0;
    }
    x -= REEL_W1_N;
    if (x < REEL_W3_N) {
        *off = 0xDE000u + x;
        *left = REEL_W3_N - x;
        return 0;
    }
    x -= REEL_W3_N;
    if (x < 23u * REEL_SECTOR) {
        reel_holed(x, 0xE5000u, 23u, off, left);
        return 0;
    }
    x -= 23u * REEL_SECTOR;
    if (x < 4u * REEL_SECTOR) {
        reel_holed(x, 0x93000u, 4u, off, left);
        return 0;
    }
    return -1;
}
