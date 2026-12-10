/* SPDX-License-Identifier: MPL-2.0 */
/* Render one note of a patch given on the command line to a 16-bit WAV, and print measurements over time.
 *   res_probe OUT.wav MODEL DECAY BRIGHT HARD A B C D NOTE VEL HOLD_MS TOTAL_MS [PRESS] */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "res.h"
#define FS 44117.6
static float pool[RES_TOTAL], buf[1 << 21];

static double pitch(const float *x, int n, double guess)   /* autocorrelation peak near the guessed period */
{
    int lo = (int)(FS / guess * 0.8), hi = (int)(FS / guess * 1.25), l, best = lo;
    double bv = -1e30, a, b, c;
    static double r[8192];
    for (l = lo - 1; l <= hi + 1; l++) {
        double s = 0;
        int i;
        for (i = 0; i + l < n; i++)
            s += x[i] * x[i + l];
        r[l] = s / (n - l);
        if (l >= lo && l <= hi && r[l] > bv) { bv = r[l]; best = l; }
    }
    a = r[best - 1]; b = r[best]; c = r[best + 1];
    return FS / (best + 0.5 * (a - c) / (a - 2 * b + c));
}
static double peak_near(const float *x, int n, double f0)   /* the strongest component within 12 % of f0 */
{
    double best = 0, bf = 0, f;
    int i;
    for (f = f0 * 0.88; f <= f0 * 1.12; f *= 1.0006) {
        double re = 0, im = 0;
        for (i = 0; i < n; i++) {
            double h = 0.5 - 0.5 * cos(2 * M_PI * i / n);
            re += h * x[i] * cos(2 * M_PI * f * i / FS);
            im += h * x[i] * sin(2 * M_PI * f * i / FS);
        }
        if (re * re + im * im > best) { best = re * re + im * im; bf = f; }
    }
    return bf;
}
static double centroid(const float *x, int n)
{
    double num = 0, den = 0;
    int k, i;
    for (k = 2; k < 400; k++) {                            /* bins of FS / 1024 up to 17 kHz */
        double re = 0, im = 0, f = k * FS / 1024.0;
        for (i = 0; i < n; i++) {
            double h = 0.5 - 0.5 * cos(2 * M_PI * i / n);
            re += h * x[i] * cos(2 * M_PI * f * i / FS);
            im += h * x[i] * sin(2 * M_PI * f * i / FS);
        }
        num += f * sqrt(re * re + im * im);
        den += sqrt(re * re + im * im);
    }
    return den > 0 ? num / den : 0;
}

int main(int argc, char **argv)
{
    uint8_t p[RES_PATCH] = {0};
    int i, note, vel, hold, total, n, off, t;
    float press = 0;
    FILE *f;
    if (argc < 14) return 2;
    for (i = 0; i < 8; i++) p[i] = (uint8_t)atoi(argv[2 + i]);
    p[R_LEVEL] = 60;
    note = atoi(argv[10]); vel = atoi(argv[11]); hold = atoi(argv[12]); total = atoi(argv[13]);
    if (argc > 14) press = (float)atof(argv[14]);
    res_init(pool);
    res_patch(p);
    n = (int)(total * FS / 1000) & ~255;
    off = (int)(hold * FS / 1000) & ~255;
    res_note_on((uint32_t)note, (uint32_t)vel);
    for (i = 0; i < n; i += 256) {
        if (i == off) res_note_off((uint32_t)note);
        if (press > 0 && i == 8192) res_pressure((uint32_t)note, press);
        res_render(buf + i, 256);
    }
    f = fopen(argv[1], "wb");
    if (f) {
        unsigned hdr[11] = {0x46464952, 36 + n * 2, 0x45564157, 0x20746d66, 16, 1u << 16 | 1u, 44100, 88200, 16u << 16 | 2u, 0x61746164, (unsigned)n * 2};
        fwrite(hdr, 4, 11, f);
        for (i = 0; i < n; i++) { short s = (short)(fmax(-1, fmin(1, buf[i])) * 32767); fwrite(&s, 2, 1, f); }
        fclose(f);
    }
    printf("  ms   peak    pitch(Hz)  cents  centroid(Hz)\n");
    {
        double f0 = 440.0 * pow(2, (note - 69) / 12.0);
        static const int T[] = {20, 60, 150, 400, 1000, 2000, 4000, 8000};
        for (t = 0; t < 8 && T[t] < total - 100; t++) {
            int a = (int)(T[t] * FS / 1000), len = 4096, k;
            double pk = 0, pt;
            for (k = 0; k < len; k++) { if (!isfinite(buf[a + k])) { printf("NOT FINITE\n"); return 1; } if (fabs(buf[a + k]) > pk) pk = fabs(buf[a + k]); }
            pt = pk > 1e-5 ? (p[0] == 0 ? pitch(buf + a, len, f0) : peak_near(buf + a, 8192, f0)) : 0;
            printf("%5d  %.4f  %9.2f  %+5.0f  %8.0f\n", T[t], pk, pt, pt > 0 ? 1200 * log2(pt / f0) : 0, pk > 1e-5 ? centroid(buf + a, 2048) : 0);
        }
    }
    printf("voices at the end: %u\n", res_active());
    return 0;
}
