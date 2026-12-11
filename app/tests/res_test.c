/* SPDX-License-Identifier: MPL-2.0 */
/* Host tests of dsp/res.c: what each model claims, measured. */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "res.h"
#include "fx.h"
#define FS 44117.6
static int fails;
#define CHECK(c, ...) do { if (!(c)) { fails++; printf("FAIL line %d: ", __LINE__); printf(__VA_ARGS__); printf("\n"); } } while (0)
static float pool[RES_TOTAL], buf[1 << 20];

static void play(const uint8_t *p8, int note, int vel, int hold, int total, float press)
{
    uint8_t p[RES_PATCH] = {0};
    int i;
    memcpy(p, p8, 8);
    p[R_LEVEL] = 60;
    res_init(pool);
    res_patch(p);
    res_note_on((uint32_t)note, (uint32_t)vel);
    for (i = 0; i < total; i += 256) {
        if (i == (hold & ~255)) res_note_off((uint32_t)note);
        if (press > 0 && i == 4096) res_pressure((uint32_t)note, press);
        res_render(buf + i, 256);
    }
}
static double peak(int a, int n)
{
    double m = 0;
    int i;
    for (i = a; i < a + n; i++) { if (!isfinite(buf[i])) return INFINITY; if (fabs(buf[i]) > m) m = fabs(buf[i]); }
    return m;
}
static double tone(int a, int n, double f)
{
    double re = 0, im = 0;
    int i;
    for (i = 0; i < n; i++) {
        double h = 0.5 - 0.5 * cos(2 * M_PI * i / n);
        re += h * buf[a + i] * cos(2 * M_PI * f * i / FS);
        im += h * buf[a + i] * sin(2 * M_PI * f * i / FS);
    }
    return re * re + im * im;
}
static double peak_near(int a, int n, double f0, double span)
{
    double best = 0, bf = 0, f;
    for (f = f0 * (1 - span); f <= f0 * (1 + span); f *= 1.0004)
        if (tone(a, n, f) > best) { best = tone(a, n, f); bf = f; }
    return bf;
}
static double centroid(int a, int n)
{
    double num = 0, den = 0;
    int k;
    for (k = 2; k < 400; k++) { double m = sqrt(tone(a, n, k * FS / 1024.0)); num += k * FS / 1024.0 * m; den += m; }
    return num / den;
}
#define MS(x) ((int)((x) * FS / 1000) & ~255)

int main(void)
{
    int note, t;
    /* the string is in tune across the keyboard, with and without stiffness */
    for (note = 28; note <= 96; note += 4) {
        uint8_t p[8] = {RES_STRING, 80, 70, 70, 0, 0, (uint8_t)(note % 8 ? 0 : 40), 0};
        double f0 = 440 * pow(2, (note - 69) / 12.0), f;
        play(p, note, 100, MS(600), MS(600), 0);
        f = peak_near(MS(100), 16384, f0, 0.06);
        CHECK(fabs(1200 * log2(f / f0)) < 6, "string note %d: %.1f cents", note, 1200 * log2(f / f0));
        if (note <= 76) {                                    /* and its overtones with it: the third harmonic, later */
            f = peak_near(MS(300), 16384, 3 * f0, 0.03);
            CHECK(fabs(1200 * log2(f / (3 * f0))) < 8 + (note % 8 ? 0 : 14), "string note %d, 3rd harmonic: %.1f cents", note, 1200 * log2(f / (3 * f0)));
        }
    }
    printf("string tuning ok\n");
    for (note = 31; note <= 73; note += 6) {                 /* the gong's strong mode (near 3 times its lowest) is on the note, two octaves up, whatever its shape */
        uint8_t p[8] = {RES_GONG, 85, 80, 50, 0, (uint8_t)(note * 7 % 90), (uint8_t)(note * 13 % 99), 0};
        double f0 = 440 * pow(2, (note - 69) / 12.0), f;
        while (f0 > 180)                                     /* (above F3 the keys play the octave below) */
            f0 /= 2;
        play(p, note, 100, MS(900), MS(900), 0);
        f = peak_near(MS(150), 16384, 4 * f0, 0.04);
        CHECK(fabs(1200 * log2(f / (4 * f0))) < 9, "gong note %d: %.1f cents", note, 1200 * log2(f / (4 * f0)));
        printf("  gong %d: %+.1f cents\n", note, 1200 * log2(f / (4 * f0)));
    }
    printf("gong tuning ok\n");
    {   /* a tension string is on the note a tenth of a second after the hardest pluck */
        uint8_t p[8] = {RES_STRING, 75, 65, 75, 99, 0, 0, 0};
        play(p, 57, 127, MS(900), MS(900), 0);
        CHECK(fabs(1200 * log2(peak_near(MS(120), 8192, 220, 0.08) / 220)) < 12, "tension string after 120 ms: %.1f cents",
              1200 * log2(peak_near(MS(120), 8192, 220, 0.08) / 220));
    }
    {   /* tension: a hard pluck starts sharp and settles; a soft one does not */
        uint8_t p[8] = {RES_STRING, 75, 60, 70, 99, 0, 0, 0};
        double f0 = 220, a, b;
        play(p, 57, 127, MS(1500), MS(1500), 0);
        a = 1200 * log2(peak_near(MS(20), 2048, f0 * 1.04, 0.08) / f0);
        b = 1200 * log2(peak_near(MS(900), 8192, f0, 0.05) / f0);
        CHECK(a > 25 && fabs(b) < 8, "hard pluck: %+.0f cents at first, %+.0f later", a, b);
        play(p, 57, 35, MS(1500), MS(1500), 0);
        a = 1200 * log2(peak_near(MS(20), 2048, f0, 0.08) / f0);
        CHECK(fabs(a) < 25, "soft pluck: %+.0f cents at first", a);
        printf("string tension glide ok\n");
    }
    {   /* the buzzing bridge keeps the high partials alive */
        uint8_t p[8] = {RES_STRING, 85, 50, 60, 0, 0, 0, 0};
        double c0, c1;
        play(p, 45, 120, MS(1200), MS(1200), 0);
        c0 = centroid(MS(500), 4096);
        p[R_B] = 85;
        play(p, 45, 120, MS(1200), MS(1200), 0);
        c1 = centroid(MS(500), 4096);
        CHECK(c1 > c0 * 1.3, "buzz: centroid %.0f Hz against %.0f without", c1, c0);
        printf("string buzz ok (%.0f Hz against %.0f)\n", c1, c0);
    }
    {   /* the gong blooms after a hard stroke, and only then */
        uint8_t p[8] = {RES_GONG, 90, 85, 35, 99, 50, 50, 0};
        double c0, c1, d0, d1, s0, s1;
        play(p, 26, 127, MS(3000), MS(3000), 0);
        c0 = centroid(MS(20), 2048);
        c1 = centroid(MS(400), 2048);
        CHECK(c1 > 1.4 * c0, "bloom: %.0f Hz at the stroke, %.0f Hz after 0.4 s", c0, c1);
        play(p, 26, 45, MS(3000), MS(3000), 0);
        s0 = centroid(MS(20), 2048);
        s1 = centroid(MS(400), 2048);
        CHECK(s1 < 1.25 * s0, "a soft stroke blooms: %.0f to %.0f Hz", s0, s1);
        p[R_A] = 0;
        play(p, 31, 127, MS(3000), MS(3000), 0);
        d0 = centroid(MS(20), 2048);
        d1 = centroid(MS(400), 2048);
        CHECK(d1 < 1.1 * d0, "without bloom it brightens: %.0f to %.0f Hz", d0, d1);
        printf("gong bloom ok (hard %.0f -> %.0f Hz, soft %.0f -> %.0f, linear %.0f -> %.0f)\n", c0, c1, s0, s1, d0, d1);
    }
    for (t = 0; t < 4; t++) {   /* bowed: held, in tune, and it stops when the bow lifts; struck: in tune and decaying */
        uint8_t p[8] = {RES_BOWL, 80, 70, 60, 70, 0, (uint8_t)(t * 25), 30};
        double f0 = 440 * pow(2, (57 + 5 * t - 69) / 12.0), a, b, f;
        play(p, 57 + 5 * t, 100, MS(3000), MS(6000), 0);
        a = peak(MS(1500), 8192);
        b = peak(MS(2600), 8192);
        f = peak_near(MS(1500), 16384, f0, 0.05);
        CHECK(a > 0.1 && fabs(a - b) < 0.25 * a, "material %d bowed: %.3f then %.3f", t, a, b);
        CHECK(fabs(1200 * log2(f / f0)) < 8, "material %d bowed: %.1f cents", t, 1200 * log2(f / f0));
        CHECK(peak(MS(5500), 8192) < 0.5 * a, "material %d: still %.3f after the bow lifted", t, peak(MS(5500), 8192));
        play(p, 57 + 5 * t, 100, MS(3000), MS(3000), 1.0f);
        CHECK(peak(MS(1500), 8192) > 1.3 * a, "material %d: pressure does not raise it (%.3f against %.3f)", t, peak(MS(1500), 8192), a);
        p[R_A] = 0;
        play(p, 57 + 5 * t, 100, MS(2000), MS(2000), 0);
        f = peak_near(MS(100), 16384, f0, 0.05);
        CHECK(fabs(1200 * log2(f / f0)) < 8 && peak(MS(50), 2048) > 0.1 && peak(MS(1500), 2048) < peak(MS(50), 2048),
              "material %d struck: %.1f cents, %.3f then %.3f", t, 1200 * log2(f / f0), peak(MS(50), 2048), peak(MS(1500), 2048));
    }
    printf("bowl bowed and struck ok\n");
    {   /* the gong under the bow: it holds, a lean on the key opens the bloom, and it dies when the key is let go */
        uint8_t p[8] = {RES_GONG, 90, 85, 30, 90, 40, 30, 35};
        double a0, c0, a1, c1;
        play(p, 43, 100, MS(6000), MS(9000), 0);
        a0 = peak(MS(4000), 8192);
        c0 = centroid(MS(4000), 4096);
        CHECK(a0 > 0.1 && a0 < 0.6 && fabs(peak(MS(5500), 8192) - a0) < 0.5 * a0, "bowed gong: %.3f then %.3f", a0, peak(MS(5500), 8192));
        CHECK(peak(MS(8700), 8192) < 0.5 * a0, "bowed gong: still %.3f after the key", peak(MS(8700), 8192));
        play(p, 43, 100, MS(6000), MS(6000), 1.0f);
        a1 = peak(MS(4000), 8192);
        c1 = centroid(MS(4000), 4096);
        CHECK(a1 > 1.5 * a0 && c1 > 1.8 * c0 && a1 < 3, "leaned on: %.3f at %.0f Hz against %.3f at %.0f Hz", a1, c1, a0, c0);
        printf("bowed gong ok (%.2f at %.0f Hz; leaned on %.2f at %.0f Hz)\n", a0, c0, a1, c1);
    }
    {   /* the body: a played string leaves the gong under it ringing */
        uint8_t p[RES_PATCH] = {RES_STRING, 75, 65, 75, 20, 0, 5, 0};
        p[R_LEVEL] = 60;
        double tail[2];
        int k, b, i;
        for (k = 0; k < 2; k++) {
            p[R_D] = k ? 85 : 0;
            res_init(pool);
            res_patch(p);
            tail[k] = 0;
            for (b = 0; b < 172 * 6; b++) {
                if (b < 172 * 4 && b % 43 == 0) { res_note_off(45 + (b / 43 + 7) % 8 * 3); res_note_on(45 + (b / 43) % 8 * 3, 120); }
                if (b == 172 * 4) for (i = 0; i < 128; i++) res_note_off((uint32_t)i);
                res_render(buf, 256);
                if (b >= 172 * 5) for (i = 0; i < 256; i++) { CHECK(isfinite(buf[i]), "body: not finite"); tail[k] += buf[i] * buf[i]; }
            }
        }
        CHECK(tail[1] > 1e-4 && tail[1] > 20 * tail[0], "body: tail %g against %g without", tail[1], tail[0]);
        printf("string body ok (tail %.1f dB above the bare strings)\n", 10 * log10(tail[1] / (tail[0] + 1e-12)));
    }
    {   /* random patches and notes: finite and bounded, and the voices come back */
        double worst = 0;
        uint8_t p[RES_PATCH];
        int i, k;
        srand(3);
        res_init(pool);
        for (t = 0; t < 1200; t++) {
            double pk;
            for (i = 0; i < (int)RES_PATCH; i++) p[i] = (uint8_t)(rand() % 128);
            res_patch(p);
            for (k = 0; k < 5; k++) res_note_on(20 + (uint32_t)rand() % 90, 1 + (uint32_t)rand() % 127);
            if (t & 1) res_pressure(128, (rand() % 100) / 99.0f);
            for (i = 0; i < 4096; i += 256) res_render(buf + i, 256);
            for (k = 0; k < 128; k++) res_note_off((uint32_t)k);
            for (i = 4096; i < 6144; i += 256) res_render(buf + i, 256);
            pk = peak(0, 6144);
            if (pk > worst) worst = pk;
            if (!(pk < 80)) { CHECK(0, "random patch %d: peak %f", t, pk); break; }
        }
        printf("1200 random patches ok (largest peak %.1f)\n", worst);
    }
    {   /* drums and the kit: every sound of the kit sounds and ends; a drum patch follows the key; parts keep apart */
        uint8_t p[RES_PATCH] = {RES_DRUM, 45, 10, 60, 70, 3, 20, 10};
        uint8_t q[RES_PATCH] = {RES_STRING, 70, 60, 70, 0, 0, 0, 0};
        int k, b, i;
        p[R_LEVEL] = q[R_LEVEL] = 60;
        for (k = 0; k < 12; k++) {
            double pk = 0, end = 0;
            res_init(pool);
            res_part_note_on(RES_KITPART, 36 + (uint32_t)k, 110);
            for (b = 0; b < 172 * 8; b++) {
                res_render(buf, 256);
                for (i = 0; i < 256; i++) { if (fabs(buf[i]) > pk) pk = fabs(buf[i]); if (b >= 172 * 8 - 4 && fabs(buf[i]) > end) end = fabs(buf[i]); }
            }
            CHECK(pk > 0.08 && pk < 3.0 && end < 0.01 && res_active() == 0, "kit sound %d: peak %.3f, %.4f at the end, %u left", k, pk, end, res_active());
        }
        res_init(pool);
        res_patch(p);
        res_note_on(33, 120);
        for (i = 0; i < 16384; i += 256) res_render(buf + i, 256);
        CHECK(peak(0, 8192) > 0.3, "kick: %.3f", peak(0, 8192));
        CHECK(fabs(1200 * log2(peak_near(6000, 8192, 55, 0.3) / 55)) < 60, "kick settles at %.1f Hz", peak_near(6000, 8192, 55, 0.3));
        res_init(pool);                                      /* a string on part 1 and a kick on the kit: both, and each ends alone */
        res_part_patch(1, q);
        res_part_note_on(1, 57, 100);
        res_part_note_on(RES_KITPART, 36, 100);
        res_render(buf, 256);
        CHECK(res_active() == 2, "two parts: %u voices", res_active());
        res_part_note_off(0, 57);
        res_render(buf, 256);
        for (i = 0; i < 100; i++) res_render(buf, 256);
        CHECK(res_active() == 1, "the string still held on its part: %u", res_active());
        res_part_note_off(1, 57);
        for (i = 0; i < 172 * 2; i++) res_render(buf, 256);
        CHECK(res_active() == 0, "released: %u", res_active());
        printf("drums, kit and parts ok\n");
    }
    {   /* a locked note: its own patch and its own place; with no lock, the samples of an unlocked note */
        static float ref[1 << 16];
        uint8_t q[RES_PATCH] = {RES_STRING, 20, 60, 50, 0, 0, 0, 0};
        res_lock_t lk;
        double e0, e1;
        int i, same = 1;
        q[R_LEVEL] = 60;
        res_init(pool);
        res_part_patch(0, q);
        res_part_note_on(0, 57, 100);
        for (i = 0; i < 65536; i += 256) res_render(ref + i, 256);
        res_init(pool);
        res_part_patch(0, q);
        res_part_note_on_with(0, 57, 100, 0);
        for (i = 0; i < 65536; i += 256) res_render(buf + i, 256);
        for (i = 0; i < 65536; i++) same &= buf[i] == ref[i];
        CHECK(same, "a note with no lock is not the note it was");
        memcpy(lk.sound, q, RES_PATCH);
        lk.sound[R_DECAY] = 95;
        lk.pan = lk.space = lk.echo = -1;
        res_init(pool);
        res_part_patch(0, q);
        res_part_note_on_with(0, 57, 100, &lk);
        q[R_DECAY] = 0;                                      /* the part's sound changed as it rings: the note keeps its own */
        res_part_patch(0, q);
        for (i = 0; i < 65536; i += 256) res_render(buf + i, 256);
        for (e0 = e1 = 0, i = 40000; i < 60000; i++) { e0 += ref[i] * ref[i]; e1 += buf[i] * buf[i]; }
        CHECK(e1 > 4 * e0 && e1 > 0, "a note locked to a long decay: %g against %g a second on", e1, e0);
        CHECK(memcmp(res_part_patch_now(0), q, 8) == 0, "the part's patch read back");
        res_part_note_on_with(0, 57, 100, &lk);              /* again as it rings: a note of its own, not the first struck again */
        res_render(buf, 256);
        CHECK(res_active() == 2, "a locked note again: %u voices", res_active());
        printf("locked notes ok (%.1f dB longer)\n", 10 * log10(e1 / (e0 > 0 ? e0 : 1e-30)));
    }
    {   /* the effects */
        static float rp[FX_ROOM], cp[FX_CHO], in[256], l[256], r[256], zero[256];
        static int16_t ep[FX_ECHO];
        fx_set_t s = {0, 0, 60, 0, 45, 0, 60};
        double e0 = 0, e1 = 0, e2 = 0, pk = 0, t_short, t_long = 0, hold0 = 0, hold1 = 0;
        int b, i, pass, first = -1;
        fx_init(rp, ep, cp);                                 /* all at 0: the sound as it came */
        fx_set(&s);
        for (b = 0; b < 40; b++) {
            for (i = 0; i < 256; i++) in[i] = (float)sin(0.05 * (b * 256 + i));
            fx_render(in, zero, zero, zero, 0, l, r, 256);
        }
        for (i = 0; i < 256; i++) CHECK(fabs(l[i] - in[i]) < 1e-3 && fabs(r[i] - in[i]) < 1e-3, "effects at 0: not dry");
        for (pass = 0; pass < 2; pass++) {                   /* the room's tail: longer when larger, and it dies */
            s.space = 99; s.size = pass ? 85 : 30;
            fx_init(rp, ep, cp); fx_set(&s);
            e0 = e1 = e2 = 0;
            for (b = 0; b < 172 * 6; b++) {
                for (i = 0; i < 256; i++) in[i] = b == 0 && i < 32 ? 1.0f : 0.0f;
                fx_render(in, zero, zero, zero, 0, l, r, 256);
                for (i = 0; i < 256; i++) {
                    if (b >= 30 && b < 60) e0 += l[i] * l[i] + r[i] * r[i];
                    if (b >= 172 * 2 && b < 172 * 2 + 30) e1 += l[i] * l[i] + r[i] * r[i];
                    if (b >= 172 * 5 && b < 172 * 5 + 30) e2 += l[i] * l[i] + r[i] * r[i];
                }
            }
            if (!pass) { t_long = e1 / e0; CHECK(e0 > 1e-6 && e2 < 1e-5 * e0, "small room: %g then %g", e0, e2); }
        }
        t_short = t_long; t_long = e1 / e0;
        CHECK(t_long > 30 * t_short && e2 < e1, "room size: -%.0f dB after 2 s small, -%.0f dB large", -10 * log10(t_short), -10 * log10(t_long));
        fx_freeze(1);                                        /* frozen: it holds */
        for (b = 0; b < 172 * 8; b++) {
            for (i = 0; i < 256; i++) in[i] = 0.0f;
            fx_render(in, zero, zero, zero, 0, l, r, 256);
            for (i = 0; i < 256; i++) { if (b < 30) hold0 += l[i] * l[i]; if (b >= 172 * 8 - 30) hold1 += l[i] * l[i]; }
        }
        CHECK(hold1 > 0.5 * hold0 && hold1 < 2 * hold0 && hold0 > 0, "frozen room: %g then %g", hold0, hold1);
        fx_freeze(0);
        s.space = 0; s.echo = 99; s.time = 60; s.fract = 0; s.regen = 0;   /* the echo: one repeat, at its time */
        fx_init(rp, ep, cp); fx_set(&s);
        for (b = 0; b < 172; b++) {
            for (i = 0; i < 256; i++) in[i] = b == 100 && i == 0 ? 1.0f : 0.0f;
            fx_render(in, zero, zero, zero, 0, l, r, 256);
            if (b > 100) for (i = 0; i < 256; i++) if (first < 0 && fabs(l[i]) > 0.2) first = (b - 100) * 256 + i;
        }
        CHECK(first > 0 && fabs(first / FS - 0.03 * pow(2, 60 * 4.6 / 99)) < 0.02, "echo at %.3f s", first / FS);
        srand(9);                                            /* every setting, a square wave: bounded */
        fx_init(rp, ep, cp);
        for (b = 0; b < 172 * 40; b++) {
            if (b % 172 == 0) {
                s.chorus = rand() % 100; s.echo = rand() % 100; s.time = rand() % 100; s.fract = rand() % 100;
                s.regen = rand() % 100; s.space = rand() % 100; s.size = rand() % 100;
                fx_set(&s);
                fx_freeze(rand() % 5 == 0);
            }
            for (i = 0; i < 256; i++) in[i] = (float)sin(0.031 * (b * 256 + i)) > 0 ? 1.0f : -1.0f;
            fx_render(in, zero, zero, zero, 0, l, r, 256);
            for (i = 0; i < 256; i++) { if (!(fabs(l[i]) <= pk)) pk = fabs(l[i]); if (!(fabs(r[i]) <= pk)) pk = fabs(r[i]); }
        }
        CHECK(pk < 12 && isfinite(pk), "effects under a square wave: peak %g", pk);
        printf("effects ok (room -%.0f dB / -%.0f dB after 2 s, frozen %.2f, echo %.3f s, peak %.1f)\n", -10 * log10(t_short),
               -10 * log10(t_long), hold1 / hold0, first / FS, pk);
    }
    printf(fails ? "%d FAILED\n" : "all passed\n", fails);
    return fails != 0;
}
