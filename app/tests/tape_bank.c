/* SPDX-License-Identifier: MPL-2.0 */
/* TAPE reading a reel bank (docs/REELS-FORMAT.md), the banks made by tools/reelbank.py in run_tests.sh: a film put in
 * a bank plays as the film does, a slower or coarser reel as the reference decodes it, a block at a run's very end is
 * read no further than its run, every kind of "no bank" is refused, an empty slot sounds nothing. Writes
 * DIR/tape_bank_render.f32 (see the end). tape_bank DIR RULE ... (the break rules made as DIR/bank_break_RULE.bank) */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
static unsigned long checked;      /* blocks the check has decoded (dsp/tape.c's hook) */
#define TAPE_CHECKED() (checked++)
#include "../dsp/tape.c"

static int fails;
static void ok(int good, const char *what)
{
    printf("%s %s\n", good ? "ok  " : "FAIL", what);
    fails += !good;
}

/* the runs, as the format lists them (not from reelmap.h: this checks it) */
static uint32_t run_a[40], run_n[40], run_f[40], nrun;
static void add_run(uint32_t n, uint32_t flash)
{
    run_a[nrun] = nrun ? run_a[nrun - 1] + run_n[nrun - 1] : 0u;
    run_n[nrun] = n;
    run_f[nrun++] = flash;
}
static void make_runs(void)
{
    static const uint32_t base[2] = {0xE5000u, 0x93000u}, sectors[2] = {23u, 4u};
    uint32_t w, i;
    add_run(11u * 4096u, 0x97000u);
    for (w = 0; w < 2u; w++) {
        add_run(0xF00u, base[w]);
        for (i = 1; i < sectors[w]; i++)
            add_run(4096u - 8u, base[w] + i * 4096u - 4096u + 0xF08u);
        add_run(4096u - 0xF08u, base[w] + (sectors[w] - 1u) * 4096u + 0xF08u);
    }
}

/* the bank in memory, served as the flash will serve it: a request across a run's end, or past the room, gets 0 */
static uint8_t img[REEL_ROOM];
static int strict;                 /* a bad request ends the test there and then */
static unsigned long bad_at;
static const uint8_t *serve(uint32_t at, uint32_t n)
{
    uint32_t i;
    for (i = 0; i < nrun; i++)
        if (at >= run_a[i] && at < run_a[i] + run_n[i])
            break;
    if (i == nrun || n == 0u || n > run_a[i] + run_n[i] - at) {
        if (strict) {
            printf("FAIL a read of %u bytes at %u, across a run's end or past the room\n", n, at);
            exit(1);
        }
        bad_at++;
        return 0;
    }
    return img + at;
}

static long load(const char *dir, const char *name)
{
    char path[512];
    FILE *f;
    long n;
    snprintf(path, sizeof path, "%s/%s", dir, name);
    memset(img, 0xFF, sizeof img);             /* erased flash past the bank */
    f = fopen(path, "rb");
    if (!f) {
        printf("FAIL cannot read %s\n", path);
        exit(1);
    }
    n = (long)fread(img, 1, sizeof img, f);
    fclose(f);
    return n;
}

#define MAXN 400000u
static float out0[2 * MAXN], out1[2 * MAXN];
/* note on deck 0 (its settings as tape_init leaves them, but for REEL and REVERSE), held till the voice ends:
 * both sides, sample by sample; the samples it lasted */
static uint32_t render(uint32_t reel, uint32_t note, int rev, float *out)
{
    static res_bus_t bus;
    uint32_t n = 0, i;
    tape_init();
    tape_set(0, TP_REEL, reel);
    tape_set(0, TP_REVERSE, rev ? 127u : 0u);
    tape_note_on(0, note, 127);
    while (tape_active() && n + 256u <= MAXN) {
        memset(&bus, 0, sizeof bus);
        tape_render(&bus, 256);
        for (i = 0; i < 256u; i++) {
            out[2u * (n + i)] = bus.b[i];
            out[2u * (n + i) + 1u] = bus.d[i];
        }
        n += 256u;
    }
    return n;
}

static int same_samples(uint32_t ra, uint32_t rb, uint32_t n)   /* every sample of two reels, forwards and back */
{
    static tblock_t ca, cb;
    uint32_t j, bad = 0;
    ca.reel = (uint8_t)ra;
    cb.reel = (uint8_t)rb;
    ca.blk[0] = ca.blk[1] = cb.blk[0] = cb.blk[1] = TB_NONE;
    for (j = 0; j < n; j++)
        bad += tape_at(&ca, j) != tape_at(&cb, j);
    for (j = n; j-- > 0;)
        bad += tape_at(&ca, j) != tape_at(&cb, j);
    return bad == 0;
}

int main(int argc, char **argv)
{
    const char *dir = argc > 1 ? argv[1] : "build/host";
    const reel_t *f0 = &REELS[0];
    uint32_t x, n0, n6, i, bad;
    int r;
    char what[160];
    make_runs();
    tape_init();

    /* reelmap.h: every logical byte where the format puts it, and the bytes left in its run */
    for (x = 0, bad = 0; x < REEL_ROOM; x++) {
        uint32_t off, left, k;
        for (k = 0; !(x < run_a[k] + run_n[k]); k++)
            ;
        bad += reel_flash(x, &off, &left) != 0 || off != run_f[k] + x - run_a[k] || left != run_a[k] + run_n[k] - x;
    }
    bad += reel_flash(REEL_ROOM, &x, &x) != -1;
    ok(bad == 0 && nrun == 30u && run_a[nrun - 1] + run_n[nrun - 1] == REEL_ROOM && REEL_ROOM == 155432u,
       "reelmap.h: 30 runs, 155,432 bytes, each byte's flash offset and run as the format lays them");

    /* no bank: the slots are empty, a note on one starts nothing */
    ok(tape_reels() == 14u && tape_bank_set(0, 0) == 0, "14 reels; no bank");
    tape_set(0, TP_REEL, 6);
    tape_note_on(0, 36, 100);
    ok(!strcmp(tape_reel_name(6), "EMPTY") && tape_slices(6) == 0u && tape_active() == 0u, "no bank: reel 6 EMPTY, a note on it starts no voice");

    /* film 0, rate 1, shift 0, in the first slot (reel 6): the film's samples and the film's sound */
    load(dir, "bank_f0.bank");
    tape_set(0, TP_REEL, 0);
    tape_note_on(0, 36, 100);
    r = tape_bank_set(serve, REEL_ROOM);
    ok(r == 1 && tape_active() == 0u, "a bank of one reel taken, the voices stopped");
    ok(!strcmp(tape_reel_name(6), "STARS") && tape_slices(6) == f0->nslice && tape_slices(13) == 0u
       && !strcmp(tape_reel_name(7), "EMPTY") && !strcmp(tape_reel_name(20), "STARS"), "the slots' names and slices");
    ok(same_samples(0, 6, f0->len), "reel 6 (film 0 in the bank): every sample as reel 0's, forwards and backwards");
    for (r = 0; r < 2; r++) {
        n0 = render(0, 36, r, out0);
        n6 = render(6, 36, r, out1);
        snprintf(what, sizeof what, "note 36 held through the reel%s: reel 6 renders as reel 0, sample for sample (%u samples)",
                 r ? ", reversed" : "", n6);
        ok(n0 == n6 && n0 > 3u * (f0->len - 256u) && !memcmp(out0, out1, sizeof(float) * 2u * n0), what);
    }
    n6 = render(6, 37, 0, out1);
    n0 = render(0, 37, 0, out0);
    ok(n0 == n6 && !memcmp(out0, out1, sizeof(float) * 2u * n0), "note 37 (the second slice) too");
    tape_init();
    tape_set(0, TP_REEL, 7);
    tape_note_on(0, 36, 100);
    ok(tape_active() == 0u, "an empty slot beside a reel: a note on it starts no voice");

    /* what a later test compares the browser's preview with: 1 s of note 36, reel 6, deck 0 as it starts, velocity
     * 127, rendered in blocks of 256 (the last one short), mono (b + d) / 2, float32 at the output's rate */
    {
        static res_bus_t bus;
        const uint32_t total = 44118u;          /* 1 s at 44,117.6 Hz */
        static float mono[44118];
        char path[512];
        FILE *f;
        tape_init();
        tape_set(0, TP_REEL, 6);
        tape_note_on(0, 36, 127);
        for (x = 0; x < total; x += 256u) {
            const uint32_t n = total - x < 256u ? total - x : 256u;
            memset(&bus, 0, sizeof bus);
            tape_render(&bus, n);
            for (i = 0; i < n; i++)
                mono[x + i] = 0.5f * (bus.b[i] + bus.d[i]);
        }
        snprintf(path, sizeof path, "%s/tape_bank_render.f32", dir);
        f = fopen(path, "wb");
        ok(f && fwrite(mono, sizeof(float), total, f) == total, "tape_bank_render.f32 written");
        if (f)
            fclose(f);
    }

    /* the bytes changed under a taken bank (the check cannot see this): a block whose first code steps below 0 plays
     * the loudest negative step, no further */
    {
        static tblock_t c;
        const uint32_t b0 = le32(img + le32(img + 16 + 16));
        static const uint8_t low[6] = {0x18, 255, 255, 255, 255, 0x80};
        memcpy(img + b0, low, sizeof low);
        c.reel = 6;
        c.blk[0] = c.blk[1] = TB_NONE;
        ok(tape_at(&c, 0) == 0x00u, "a step out of range in a block that changed after the check: held at the range's end");
    }

    /* the same audio at half the film's rate: as long, and alike */
    load(dir, "bank_f0r2.bank");
    ok(tape_bank_set(serve, REEL_ROOM) == 1, "a rate-2 reel taken");
    n0 = render(0, 36, 0, out0);
    n6 = render(6, 36, 0, out1);
    {
        double ab = 0, aa = 0, bb = 0;
        const uint32_t n = n0 < n6 ? n0 : n6;
        for (i = 0; i < n; i++) {
            ab += (double)out0[2u * i] * out1[2u * i];
            aa += (double)out0[2u * i] * out0[2u * i];
            bb += (double)out1[2u * i] * out1[2u * i];
        }
        snprintf(what, sizeof what, "rate 2: as long as the film's render, give or take a block (%u, %u), and like it (correlation %.3f)",
                 n0, n6, ab / sqrt(aa * bb + 1e-30));
        ok((n0 > n6 ? n0 - n6 : n6 - n0) <= 256u && ab / sqrt(aa * bb + 1e-30) > 0.9, what);
    }

    /* shift 4: the steps as the reference decodes them */
    {
        static uint8_t want[MAXN];
        static tblock_t c;
        FILE *f;
        char path[512];
        uint32_t n;
        load(dir, "bank_f0s4.bank");
        ok(tape_bank_set(serve, REEL_ROOM) == 1, "a shift-4 reel taken");
        snprintf(path, sizeof path, "%s/bank_f0s4.mu", dir);
        f = fopen(path, "rb");
        n = f ? (uint32_t)fread(want, 1, sizeof want, f) : 0u;
        if (f)
            fclose(f);
        c.reel = 6;
        c.blk[0] = c.blk[1] = TB_NONE;
        for (x = 0, bad = 0; x < n; x++)
            bad += tape_at(&c, x) != want[x];
        snprintf(what, sizeof what, "shift 4: every sample as reelbank.py decodes it (%u samples, %u wrong)", n, bad);
        ok(n == f0->len && bad == 0, what);
    }

    /* rate 3, its last block and four bytes ending on the first run's last byte, played backwards from there */
    load(dir, "bank_f0r3end.bank");
    strict = 1;
    ok(tape_bank_set(serve, REEL_ROOM) == 1, "a rate-3 reel ending on a run's last byte taken");
    n6 = render(6, 36, 1, out1);
    for (i = 0, x = 0; i < 2u * n6; i++)
        x += out1[i] != 0.0f;
    ok(n6 + 2048u > 3u * f0->len && x > n6, "rate 3, reversed from a block at a run's end: played through, no read past the run");
    strict = 0;

    /* the check's work is bounded by the bank's size (reelbank.py crafted), counted in blocks decoded: a crafted bank
     * refused before one is decoded, an honest bank with as many blocks as fit, the most a bank the rules take asks */
    {
        unsigned long crowd, alike;
        load(dir, "bank_crowded.bank");
        checked = 0;
        r = tape_bank_set(serve, REEL_ROOM);
        crowd = checked;
        snprintf(what, sizeof what, "the crowded bank (a third rate, 4 bits, full): 8 reels taken, %lu blocks decoded", crowd);
        ok(r == 8 && crowd > 1200u, what);
        load(dir, "bank_hostile.bank");
        checked = 0;
        r = tape_bank_set(serve, REEL_ROOM);
        snprintf(what, sizeof what, "the hostile bank (eight slots on one table): refused, %lu blocks decoded", checked);
        ok(r == 0 && checked == 0u && !strcmp(tape_reel_name(6), "EMPTY"), what);
        load(dir, "bank_alike.bank");
        checked = 0;
        r = tape_bank_set(serve, REEL_ROOM);
        alike = checked;
        snprintf(what, sizeof what, "the most work a bank the rules take can ask: %lu blocks, against the crowded bank's %lu", alike, crowd);
        ok(r == 1 && alike == (REEL_ROOM - 720u) / 41u && alike <= 4u * crowd, what);
    }

    /* each kind of no bank */
    for (i = 2; i < (uint32_t)argc; i++) {
        char name[128];
        snprintf(name, sizeof name, "bank_break_%s.bank", argv[i]);
        load(dir, "bank_f0.bank");             /* a sound bank first: the broken one must drop it */
        tape_bank_set(serve, REEL_ROOM);
        load(dir, name);
        r = tape_bank_set(serve, REEL_ROOM);
        snprintf(what, sizeof what, "no bank: %s", argv[i]);
        ok(r == 0 && !strcmp(tape_reel_name(6), "EMPTY") && tape_slices(6) == 0u, what);
    }
    ok(argc > 2, "the break rules given");

    snprintf(what, sizeof what, "no read across a run's end or past the room (%lu)", bad_at);
    ok(bad_at == 0, what);
    printf("%s tape_bank\n", fails ? "FAIL" : "ok  ");
    return fails != 0;
}
