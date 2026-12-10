/* SPDX-License-Identifier: MPL-2.0 */
/* A patch's loudness, for tools/presets.py: level 8-PARAMS OCT -> "rms peak tail" of two notes held 2.5 s. */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include "res.h"
static float pool[RES_TOTAL], buf[256], all[1 << 18];
int main(int argc, char **argv)
{
    uint8_t p[RES_PATCH] = {0};
    int i, b, n = 0, root, w;
    double best = 0, pk = 0, tail = 0;
    if (argc < 10) return 2;
    for (i = 0; i < 8; i++) p[i] = (uint8_t)atoi(argv[1 + i]);
    p[R_LEVEL] = 60;
    root = 57 + 12 * (atoi(argv[9]) - 2);
    res_init(pool);
    res_patch(p);
    for (b = 0; b < 172 * 5; b++) {
        if (b == 0) res_note_on((uint32_t)root, 110);
        if (b == 30) res_note_on((uint32_t)root + 7, 110);
        if (b == 60) res_pressure(128u, 0.5f);
        if (b == 172 * 5 / 2) { res_note_off((uint32_t)root); res_note_off((uint32_t)root + 7); }
        res_render(buf, 256);
        for (i = 0; i < 256; i++) { if (!isfinite(buf[i])) { printf("nan\n"); return 1; } all[n++] = buf[i]; }
    }
    for (w = 0; w + 22050 <= n; w += 4410) {               /* the loudest half second */
        double s = 0;
        for (i = 0; i < 22050; i++) s += all[w + i] * all[w + i];
        if (s > best) best = s;
    }
    for (i = 0; i < n; i++) if (fabs(all[i]) > pk) pk = fabs(all[i]);
    for (i = n - 22050; i < n; i++) tail += all[i] * all[i];
    printf("%.5f %.4f %.5f\n", sqrt(best / 22050), pk, sqrt(tail / 22050));
    return 0;
}
