/* SPDX-License-Identifier: MPL-2.0 */
/* What TAPE's render costs on this computer: four voices on the films (deck 0, notes 36..39 on reels 0..3, held),
 * 40,000 blocks of 256, the least of 7 runs. Not part of the suite (a time, not a test); to set against another
 * tree's dsp/tape.c, built the same way (from app/):
 *   cc -O2 -ffp-contract=off -I../base/include -Idsp tests/tape_bench.c dsp/tape.c -lm -o build/host/tape_bench */
#include <stdio.h>
#include <string.h>
#include <time.h>
#include "tape.h"
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec * 1e-9; }
int main(void)
{
    static res_bus_t bus;
    double best = 1e9, sink = 0;
    int run, b, k;
    tape_init();
    for (run = 0; run < 7; run++) {
        double t0 = now();
        for (b = 0; b < 40000; b++) {
            if (b % 600 == 0) {
                tape_all_off(); tape_init();
                for (k = 0; k < 4; k++) { tape_set(0, TP_REEL, (uint32_t)k); tape_note_on(0, 36u + (uint32_t)k, 100); }
            }
            memset(&bus, 0, sizeof bus);
            tape_render(&bus, 256);
            sink += bus.b[17];
        }
        double t = (now() - t0) / 40000 * 1e6;
        if (t < best) best = t;
    }
    printf("%.3f us a block of 256, 4 voices (active %u) %g\n", best, tape_active(), sink);
    return 0;
}
