/* SPDX-License-Identifier: MPL-2.0 */
/* Nonlinear resonators: see res.h. */
#include "res.h"
#include "fastmath.h"

#define FS 44117.6f
#define NLINE 3u                   /* the gong's loops, 1024 floats each */
#define NPNF 4u                    /* nonlinear filters a loop */
#define NBAND 6u                   /* the bowl's modes, 512 floats each */
#define SM 2047u                   /* the string's delay mask */
#define GM 1023u
#define BM 511u

typedef struct {
    uint32_t di;
    float frac, lp, a1x, a1y, a2x, a2y, dc, pz[NPNF], pa[NPNF];
} gline_t;

typedef struct {
    uint32_t di;
    float frac, b0, a1, a2, z1, z2, g, vw;
    uint8_t on, asleep;
} band_t;

typedef struct {
    float *dl;
    uint32_t age, w, quiet, rng;
    uint8_t model, note, vel, down, active;
    float press, amp;
    /* the exciter: a pluck's noise or a mallet's pulse */
    uint32_t ex_n, ex_len, ex_w, ex_pos;
    float ex_amp, ex_lp, ex_g;
    /* string */
    float D, lp, g, rho, apx, apy, c, e, tens, bz, last, env, sdc;
    /* gong */
    gline_t ln[NLINE];
    float bloom, depth, trap, br, ba1, by1, by2, bx1, bx2;
    /* bowl */
    band_t bd[NBAND];
    float vsum, bow, bow_tgt, bow_rate, bow_max;
    const float *xin;              /* the body: what the strings give it */
    const uint8_t *pp;             /* its patch: the part's, or the kit's */
    uint8_t part, kit;
    uint8_t sus;                   /* held by the pedal after its key */
    uint8_t lk;                    /* a locked note's own place: bit 0 its pan, 1 its room, 2 its echo (lpan, lsend, lecho) */
    uint8_t own[RES_PATCH];        /* and its own patch (pp is this) */
    float lpan, lsend, lecho;
    float gain, send;
    float cs[4];                   /* the part's colour: the filter's two states, the crusher's phase and held sample */
} voice_t;

static uint8_t part[RES_PARTS][RES_PATCH];
#define patch part[0]              /* the panel's */

/* the drums: a membrane's two modes whose pitch falls as it is struck, and noise through a filter */
typedef struct {
    uint8_t active, slot, bus, flam;
    uint8_t note, held;            /* a part's drum: its key, and whether it is down (1) or let go under the pedal (2) */
    uint8_t long_;                 /* its DECAY is past 70: a bass, damped when its key is let go (drum_release) */
    float ph, ph2, f, ov, ratio, bend, ea, da, ep, dp, en, dn, nlp, nl1, nl2, nc, ncl, namt, tamt, amp, send, click, clp, pl, pr;
    uint32_t rng, t;
} drum_t;
#define NDRUM 10u
static drum_t drum[NDRUM];
static uint32_t drum_next;
static float duck;                 /* 1 as the kit's kick lands, then falling away: the parts under it step back */
/* how far each part steps back under the kick (0 not at all .. 1 to nothing), and how fast it comes back (the fall's
 * factor a sample). A part's gain goes from duck_g0 to duck_g1 across a block: no step to click on a held note. */
static float part_duck[RES_PARTS], duck_fall, duck_g0[RES_PARTS], duck_g1[RES_PARTS];

/* the kit: twelve sounds, one a pitch class (C kick, C# rim, D snare, D# clap, E tight snare, F low tom, F# closed
 * hat, G mid tom, G# crash (a gong), A high tom, A# open hat, B ride): model .. D, the room, -, the note.
 * (E is a shaker.) */
static const uint8_t KIT[12][RES_PATCH] = {
    {RES_DRUM, 58, 5, 75, 72, 2, 25, 8, 0, 0, 0, 0, 0, 0, 0, 73, 31},
    {RES_DRUM, 12, 80, 95, 10, 35, 66, 8, 10, 0, 0, 0, 0, 0, 0, 72, 84},
    {RES_DRUM, 28, 55, 80, 22, 66, 52, 46, 18, 0, 0, 0, 0, 0, 0, 79, 56},
    {RES_DRUM, 10, 0, 50, 0, 99, 48, 38, 25, 0, 0, 0, 0, 0, 0, 74, 60},
    {RES_DRUM, 5, 0, 20, 0, 99, 63, 30, 8, 0, 0, 0, 0, 0, 0, 70, 60},
    {RES_DRUM, 48, 25, 55, 35, 8, 30, 15, 15, 0, 0, 0, 0, 0, 0, 78, 43},
    {RES_DRUM, 5, 0, 50, 0, 99, 65, 14, 5, 0, 0, 0, 0, 0, 0, 88, 60},
    {RES_DRUM, 48, 25, 55, 35, 8, 30, 15, 15, 0, 0, 0, 0, 0, 0, 78, 48},
    {RES_DRUM, 5, 0, 60, 0, 99, 90, 96, 99, 0, 0, 0, 0, 0, 0, 60, 62},   /* the crash: air, long, quiet, and mostly in the room */
    {RES_DRUM, 48, 25, 55, 35, 8, 30, 15, 15, 0, 0, 0, 0, 0, 0, 78, 53},
    {RES_DRUM, 5, 0, 50, 0, 99, 65, 48, 10, 0, 0, 0, 0, 0, 0, 85, 60},
    {RES_DRUM, 5, 0, 70, 0, 99, 68, 62, 20, 0, 0, 0, 0, 0, 0, 72, 96},
};
#define KIT_NOTE R_OCT             /* (the kit's rows keep their note where a patch keeps its octave) */
static voice_t voice[RES_NV], body;      /* the body: a gong the strings' bridge stands on (STRING's BODY) */
static float body_send, body_in[256], body_out[256];
static uint32_t body_quiet;
static uint32_t age_now;
static uint8_t retune;             /* the patch changed: sounding voices take the new values at the next render */
static float dc_x[7], dc_y[7];
typedef struct {
    float a1, a2, a3, k, inc, pre, post, bias, off;
    uint8_t mode, on, clean, cc[RES_COL_N];
} colour_t;
static colour_t col[RES_PARTS];
static uint8_t col_any;            /* some part has a colour or is clean: the drums are then made part by part */

static float drive_shape(float x)                        /* tanh, near enough (to 2% up to 3, flat beyond) */
{
    float x2;
    x = x > 3.0f ? 3.0f : x < -3.0f ? -3.0f : x;
    x2 = x * x;
    return x * (27.0f + x2) / (27.0f + 9.0f * x2);
}

static void colour_set(uint32_t p)
{
    colour_t *c = &col[p];
    uint32_t k;
    float fc = fm_minf(0.45f * FS, 60.0f * fm_exp2f((float)c->cc[RES_COL_CUT] * (8.06f / 127.0f))), g = fm_tanf(3.14159265f * fc / FS);
    c->k = 2.0f - 1.9f * (float)c->cc[RES_COL_RES] * (1.0f / 127.0f);
    c->a1 = 1.0f / (1.0f + g * (g + c->k));
    c->a2 = g * c->a1;
    c->a3 = g * c->a2;
    c->mode = c->cc[RES_COL_MODE] < 43u ? 0u : c->cc[RES_COL_MODE] < 86u ? 1u : 2u;
    c->inc = 1.0f / (1.0f + (float)c->cc[RES_COL_CRUSH] * (11.0f / 127.0f));
    {   /* the drive: up to 30 dB into a soft clipper, a little off centre (so there are even harmonics too: a growl,
         * not a buzz), and turned down after by most of what it gained */
        const float d = (float)c->cc[RES_COL_DRIVE] * (1.0f / 127.0f);
        c->pre = fm_exp2f(d * 5.0f);
        c->bias = 0.35f * d;
        c->off = drive_shape(c->bias);
        c->post = fm_exp2f(-d * 1.9f);                    /* (about as loud at any setting, measured on the basses) */
    }
    c->on = (uint8_t)(((c->mode != 0u || c->cc[RES_COL_CUT] < 127u) ? 1u : 0u) | (c->cc[RES_COL_CRUSH] ? 2u : 0u) | (c->cc[RES_COL_DRIVE] ? 4u : 0u));
    col_any = 0;
    for (k = 0; k < RES_PARTS; k++)
        col_any |= col[k].on | col[k].clean;
}

static void colour_run(const colour_t *c, float *s, float *x, uint32_t n)   /* s: four floats of state */
{
    uint32_t i;
    if (c->on & 4u) {                                     /* the drive */
        const float pre = c->pre, post = c->post, bias = c->bias, off = c->off;
        for (i = 0; i < n; i++)
            x[i] = (drive_shape(x[i] * pre + bias) - off) * post;
    }
    if (c->on & 2u) {                                     /* the crusher: a sample held until the slower clock ticks */
        float ph = s[2], held = s[3];
        const float inc = c->inc;
        for (i = 0; i < n; i++) {
            ph += inc;
            if (ph >= 1.0f) {
                ph -= 1.0f;
                held = x[i];
            }
            x[i] = held;
        }
        s[2] = ph;
        s[3] = held;
    }
    if (c->on & 1u) {                                     /* the filter: a state-variable one (trapezoidal), 12 dB an octave */
        float ic1 = s[0], ic2 = s[1];
        const float a1 = c->a1, a2 = c->a2, a3 = c->a3, k = c->k;
        const uint32_t mode = c->mode;
        for (i = 0; i < n; i++) {
            float v3 = x[i] - ic2, v1 = a1 * ic1 + a2 * v3, v2 = ic2 + a2 * ic1 + a3 * v3;
            ic1 = 2.0f * v1 - ic1;
            ic2 = 2.0f * v2 - ic2;
            x[i] = mode == 0u ? v2 : mode == 1u ? v1 : x[i] - k * v1 - v2;
        }
        s[0] = fm_flush(ic1);
        s[1] = fm_flush(ic2);
    }
}
static float part_vol[RES_PARTS];   /* MIDI volume: 1 at 100 */
static float part_bend[RES_PARTS];  /* pitch bend, semitones */
static uint8_t part_sus[RES_PARTS]; /* the sustain pedal */
static float part_bendf[RES_PARTS]; /* the bend as a ratio, for the drums of a part (an 808's glide) */
static float part_pan[RES_PARTS];   /* MIDI pan: -1 left .. 1 right */
static float part_send[RES_PARTS];  /* into the room: below 0, as the patch asks */
static float part_echo[RES_PARTS];  /* into the delay */
static float part_spread[RES_PARTS];/* how far a part's notes are set apart, left and right, by pitch */
static const float SPREAD[7] = {-0.6f, 0.9f, -0.2f, 0.5f, -1.0f, 0.2f, 1.0f};
/* where the kit's sounds sit (by pitch class): the kick and the snare in the middle, the hats against the ride */
static const float KITPAN[12] = {0.0f, -0.25f, 0.0f, 0.2f, -0.5f, -0.4f, 0.4f, 0.0f, -0.35f, 0.4f, 0.4f, -0.5f};

/* ----------------------------------------------------------------- tuning --- */
static float t60(const uint8_t *p)  /* seconds: 0.15 .. 19 */
{
    return 0.15f * fm_exp2f((float)p[R_DECAY] * (7.0f / 99.0f));
}
static float loop_gain(float period_s, float t)          /* the gain a round trip that leaves -60 dB after t */
{
    return fm_exp2f(-9.966f * period_s / t);
}

/* What each rings at, as multiples of the note. A real bowl, glass or plate has partials a quarter-tone and more from
 * any scale (2.778, 2.32, 1.59 ...), and struck low or loud those partials ARE what is heard: the note pressed was
 * not the note that sounded. Each is kept in its own shape but set on the nearest octaves, fifths and fourths (the
 * glass keeps a ninth), which belong to the note in any key; the beating pairs and the bow do the rest. */
static const float MODES[4][NBAND] = {                   /* (each a few cents wide of the exact interval: exact, the bow locks
                                                           * them into one wave that grows and grows) */
    {1.0f, 4.0f, 10.0f, 3.011f, 17.0f, 6.03f},            /* a bar, cut under as a marimba's and a vibraphone's are: 1 : 4 : 10 */
    {1.0f, 3.009f, 5.352f, 8.03f, 12.06f, 16.09f},        /* a singing bowl (2.778 5.181 8.163 11.66 15.64 untuned) */
    {1.0f, 2.256f, 4.012f, 6.022f, 9.04f, 12.06f},        /* a wine glass (2.32 4.25 6.63 9.38 12.5) */
    {1.0f, 1.504f, 2.006f, 2.676f, 3.011f, 4.016f},       /* a plate (1.59 2.14 2.65 3.16 3.65) */
};

static float level_gain(uint32_t level)                  /* 0.4 dB a step about 60 */
{
    return fm_exp2f(((float)level - 60.0f) * (0.4f / 6.0206f));
}

#define GONG_TOP 180.0f            /* Hz: the highest note a gong is made for (F3) */
static float tanw(float x)                               /* tan, of any angle */
{
    x -= FM_PI * (float)(int32_t)(x * (1.0f / FM_PI) + (x < 0.0f ? -0.5f : 0.5f));
    return fm_tanf(fm_clampf(x, -1.5706f, 1.5706f));
}

static float at2(float y, float x)                       /* atan2 for y >= 0 (a filter's phase), to 1e-4 */
{
    float z, inv = 0.0f, s = 1.0f, z2, r;
    if (x < 0.0f)
        return FM_PI - at2(y, -x);
    if (x < 1e-9f)
        return 0.5f * FM_PI;
    z = y / x;
    if (z < 0.0f) { z = -z; s = -1.0f; }
    if (z > 1.0f) { z = 1.0f / z; inv = 1.0f; }
    z2 = z * z;
    r = z * (0.99997726f + z2 * (-0.33262347f + z2 * (0.19354346f + z2 * (-0.11643287f + z2 * (0.05265332f - 0.01172120f * z2)))));
    return s * (inv > 0.0f ? 0.5f * FM_PI - r : r);
}

/* The gong's mode search (below) depends on SIZE alone and cost a seventh of a block: eight gongs struck at once, each
 * searching, overran. It is done once for a SIZE and kept. */
static float gbest[100];

static void voice_tune(voice_t *v)                       /* the patch's values for this voice's note */
{
    uint32_t i;
    float f = 440.0f * fm_exp2f(((float)v->note + (v->kit ? 0.0f : part_bend[v->part]) - 69.0f) * (1.0f / 12.0f));
    float b = (float)v->pp[R_BRIGHT] * (1.0f / 99.0f), t = t60(v->pp);
    float pa = (float)v->pp[R_A] * (1.0f / 99.0f), pb = (float)v->pp[R_B] * (1.0f / 99.0f);
    float pc = (float)v->pp[R_C] * (1.0f / 99.0f), pd = (float)v->pp[R_D] * (1.0f / 99.0f);
    if (v->model == RES_STRING) {
        float d;
        v->g = 0.01f + 0.45f * (1.0f - b) * (1.0f - b);   /* the loss: a two-point average, gentle on the highs */
        v->c = -0.75f * pc;
        d = FS / f - v->g - (1.0f - v->c) / (1.0f + v->c);
        if (d < 2.0f) {                                   /* too short for the stiffness: without it */
            v->c = 0.0f;
            d = FS / f - v->g - 1.0f;
        }
        /* The loop's DC trap leads, and by less the higher the partial: with one corner for every string, a low
         * string's fundamental was put right and its overtones left a quarter of a semitone flat. The corner now goes
         * with the note (the lead never more than a thousandth of the period), and the little that is left is allowed for. */
        v->trap = fm_minf(0.0012f, 0.00628f * FM_TWO_PI * f / FS);
        d += v->trap * (FS / (FM_TWO_PI * f)) * (FS / (FM_TWO_PI * f));
        v->D = fm_clampf(d, 3.0f, (float)(SM - 3u));
        /* (the buzz spends the string's energy in the high partials: the loop is given some back) */
        v->rho = loop_gain(1.0f / f, v->down ? t * (1.0f + 3.0f * pb) : fm_minf(t, 0.25f));
        v->tens = 0.06f * pa;
        v->bz = 0.12f * pb;
        if (pb > 0.0f)
            v->D = fm_clampf(v->D - (1.0f + v->bz * v->bz) / (1.0f - v->bz * v->bz), 3.0f, (float)(SM - 3u));
    } else if (v->model == RES_GONG) {
        float ratio[NLINE], g = 0.5f + 0.5f * b, c = -0.8f * pb, mean = 0.0f;
        float lo, hi, len;
        while (f > GONG_TOP)                              /* a gong smaller than this is its lowest modes and little else: the
                                                           * keys above play the octave below */
            f *= 0.5f;
        ratio[0] = 1.0f;
        ratio[1] = 1.0f / (1.28f + 0.4f * pc);
        ratio[2] = 1.0f / (1.71f + 0.9f * pc);
        /* the loops meet at a junction that turns each wave over, so the gong's lowest mode is not a loop's own: it is
         * the first w with tan(w d1 / 2) + tan(w d2 / 2) + tan(w d3 / 2) = 0, between the two longest loops' poles.
         * Found here for loops of length ratio[], then the lengths are scaled to put it on the note. */
        lo = FM_PI * 1.0005f;
        hi = FM_PI / ratio[1] * 0.9995f;
        for (i = 0; i < 24u && gbest[v->pp[R_C] % 100u] == 0.0f; i++) {   /* (the search depends on SIZE alone: done once, gbest) */
            float th = 0.5f * (lo + hi);
            if (fm_tanf(th * 0.5f) + fm_tanf(th * ratio[1] * 0.5f) + fm_tanf(th * ratio[2] * 0.5f) < 0.0f)
                lo = th;
            else
                hi = th;
        }
        {   /* The lowest mode is faint and the ear does not take the pitch from it: the gong's strong modes stand near
             * 3 : 4 : 6 : 9 : 12 of a tone a fourth below it. So the mode near 3.05 times the lowest is found (a root of
             * the same sum, the one rising through zero nearest there) and THAT is put on the note, two octaves up:
             * the strong modes are then the note's own 3rd, 4th, 6th, 9th and 12th harmonics, near enough, and a gong
             * asked for D sounds D. The loops' filters are allowed for at that mode's frequency, not at none. */
            float th0 = 0.5f * (lo + hi), want = 3.05f * th0, best = want, bd = 1e9f, prev = 0.0f, pth = 0.0f, w4, cw, sw, dlp, dap, a1 = 1.0f - g;
            for (i = 0; i <= 96u && gbest[v->pp[R_C] % 100u] == 0.0f; i++) {
                float th = th0 * (2.4f + 1.4f * (float)i * (1.0f / 96.0f));
                float F = tanw(th * 0.5f) + tanw(th * ratio[1] * 0.5f) + tanw(th * ratio[2] * 0.5f);
                if (i && prev < 0.0f && F >= 0.0f && F - prev < 40.0f) {      /* (a pole falls through zero the other way) */
                    float l2 = pth, h2 = th;
                    uint32_t k;
                    for (k = 0; k < 14u; k++) {
                        float m = 0.5f * (l2 + h2);
                        if (tanw(m * 0.5f) + tanw(m * ratio[1] * 0.5f) + tanw(m * ratio[2] * 0.5f) < 0.0f)
                            l2 = m;
                        else
                            h2 = m;
                    }
                    if (fm_fabsf(0.5f * (l2 + h2) - want) < bd) {
                        bd = fm_fabsf(0.5f * (l2 + h2) - want);
                        best = 0.5f * (l2 + h2);
                    }
                }
                prev = F;
                pth = th;
            }
            if (gbest[v->pp[R_C] % 100u] != 0.0f)
                best = gbest[v->pp[R_C] % 100u];
            gbest[v->pp[R_C] % 100u] = best;
            len = best * FS / (FM_TWO_PI * 4.0f * f);
            while (len > (float)(GM - 8u))                /* below the lowest the memory holds: an octave up */
                len *= 0.5f;
            /* The loops' common motion has a mode of its own far below the note, made by the DC trap: on a small gong
             * it rose to a 50 Hz hum that outlasted (and under the bow outgrew) the gong. The trap's corner now goes
             * with the note, a sixteenth of it, where that mode loses a third of a dB a turn and the note's modes
             * nothing to speak of; and the bow hears only about the note's own mode (below). */
            v->trap = fm_maxf(0.0012f, FM_TWO_PI * f * (1.0f / 16.0f) / FS);
            w4 = best / len;                              /* that mode's frequency, radians a sample */
            w4 = fm_minf(w4, 2.6f);
            /* the bow listens through a resonance on that mode, so that is the one it holds: the gong sings the note */
            v->br = 1.0f - fm_minf(0.2f, 0.075f * w4);
            v->ba1 = -2.0f * v->br * fm_cosf(w4);
            cw = fm_cosf(w4);
            sw = fm_sinf(w4);
            dlp = at2(a1 * sw, 1.0f - a1 * cw) / w4;                               /* the loop's lowpass */
            dap = 2.0f * (at2(sw, c + cw) - at2(c * sw, 1.0f + c * cw)) / w4;      /* its two dispersion allpasses */
            for (i = 0; i < NLINE; i++) {
                float d = len * ratio[i] - dlp - dap - (float)NPNF;
                d += at2(v->trap, w4) / w4;               /* (the loop's DC trap leads by this much) */
                d = fm_clampf(d, 2.0f, (float)(GM - 2u));
                v->ln[i].di = (uint32_t)(int32_t)d;
                v->ln[i].frac = d - (float)v->ln[i].di;
                mean += len * ratio[i];
            }
        }
        v->g = g;
        v->c = c;
        v->rho = loop_gain(mean / (float)NLINE / FS, t);
        v->bloom = 0.7f * pa;
        v->bow_max = pd;
        v->bow_rate = 1.0f / (FS * 0.4f);
        v->bow_tgt = v->down ? 1.0f : 0.0f;
    } else {
        uint32_t mat = v->pp[R_C] * 4u / 100u;
        if (!v->down && pa == 0.0f && v->pp[R_DECAY] < 75u)   /* a struck bar let go is damped, unless it is one made to ring */
            t = fm_minf(t, 0.3f + 0.02f * (float)v->pp[R_DECAY]);
        float split = 0.012f * pb;
        while (FS / f > (float)(BM - 2u))                 /* below the lowest the memory holds: an octave up */
            f *= 2.0f;
        for (i = 0; i < NBAND; i++) {
            band_t *q = &v->bd[i];
            float r = split > 0.0f ? MODES[mat][i / 2u] * ((i & 1u) ? 1.0f + split * (1.0f - 0.2f * (float)(i / 2u)) : 1.0f)
                                   : MODES[mat][i];
            float fk = f * r, d = FS / fk, tk = t / (1.0f + (1.0f - b) * 1.5f * (float)i), rad = 0.999f;
            q->on = fk < FS * 0.42f && d >= 3.0f;
            q->asleep = 0;
            if (!q->on)
                continue;
            q->di = (uint32_t)(int32_t)d;
            q->frac = d - (float)q->di;
            q->a2 = rad * rad;
            q->a1 = -2.0f * rad * fm_cosf(FM_TWO_PI * fk / FS);
            q->b0 = 0.5f - 0.5f * q->a2;
            q->g = loop_gain(1.0f / fk, tk);
            q->vw = 1.0f / (1.0f + 0.7f * (float)(split > 0.0f ? i / 2u : i));
        }
        v->bow_max = pa;
        v->bow_rate = 1.0f / (FS * (0.005f + 1.5f * pd * pd));
        v->bow_tgt = v->down ? 1.0f : 0.0f;
    }
}

/* ----------------------------------------------------------------- voices --- */
static void voice_strike(voice_t *v, uint32_t vel);

static void voice_start(voice_t *v, const uint8_t *pp, uint32_t prt, uint32_t kit, uint32_t note, uint32_t vel)
{
    uint32_t i;
    for (i = 0; i < RES_POOL; i++)
        v->dl[i] = 0.0f;
    v->pp = pp;
    v->lk = 0;
    v->part = (uint8_t)prt;
    v->kit = (uint8_t)kit;
    v->model = pp[R_MODEL];
    v->note = (uint8_t)note;
    v->active = 1;
    v->sus = 0;
    v->w = 0u;
    v->xin = 0;
    v->lp = v->apx = v->apy = v->e = v->last = v->env = v->sdc = 0.0f;
    v->vsum = v->bow = v->depth = v->by1 = v->by2 = v->bx1 = v->bx2 = 0.0f;
    v->ex_lp = 0.0f;
    for (i = 0; i < NLINE; i++) {
        gline_t *l = &v->ln[i];
        uint32_t j;
        l->lp = l->a1x = l->a1y = l->a2x = l->a2y = l->dc = 0.0f;
        for (j = 0; j < NPNF; j++)
            l->pz[j] = l->pa[j] = 0.0f;
    }
    for (i = 0; i < NBAND; i++)
        v->bd[i].z1 = v->bd[i].z2 = 0.0f;
    voice_strike(v, vel);
}

static void voice_strike(voice_t *v, uint32_t vel)       /* the pluck or the stroke, on a voice at rest or ringing */
{
    float a = (float)vel * (1.0f / 127.0f), hard = (float)v->pp[R_HARD] * (1.0f / 99.0f);
    v->vel = (uint8_t)vel;
    v->down = 1;
    v->cs[0] = v->cs[1] = v->cs[3] = 0.0f;
    v->cs[2] = 1.0f;
    v->age = ++age_now;
    v->quiet = 0u;
    v->press = 0.0f;
    v->amp = a * a;
    v->gain = level_gain(v->pp[R_LEVEL]) * part_vol[v->kit ? RES_KITPART : v->part];
    v->send = (float)v->pp[R_SPACE] * (1.0f / 99.0f);
    voice_tune(v);
    if (v->model == RES_STRING) {
        /* a pluck: the string pulled aside at a fifth of its length and let go. In the loop that is one smooth pulse
         * and, the time to the bridge and back later, its opposite: the same every time (a burst of noise, the usual
         * way, gives every note another tone). Narrower when hard; a trace of noise for the finger */
        v->ex_w = 3u + (uint32_t)(int32_t)((1.0f - hard * (0.3f + 0.7f * a)) * 34.0f);
        v->ex_pos = (uint32_t)(int32_t)(v->D * 0.19f) + 2u;
        /* A pulse of one width for every string gave a low E its first twenty-five harmonics alike and nothing to
         * speak of in the fundamental: every bass was all twang, 6% of it below 100 Hz. A finger is not narrower on
         * a longer string: below about 105 Hz the pulse widens with the string, up to nine tenths of the way to its
         * echo from the bridge. A PICK is as narrow on any string: plucked as hard as can be the pulse hardly widens,
         * and a picked bass keeps its harmonics up to 2 kHz (its growl) with the low end under them. */
        if (v->D > 420.0f) {
            uint32_t w = v->ex_w + (uint32_t)(int32_t)((0.34f - 0.33f * hard * a) * (v->D - 420.0f));
            uint32_t top = (uint32_t)(int32_t)(0.9f * (float)v->ex_pos);
            v->ex_w = w < top ? w : top;
        }
        v->ex_len = v->ex_n = v->ex_w + v->ex_pos + 1u;
        v->ex_g = 0.5f;
        v->ex_amp = 1.5f * v->amp;
        v->e = v->amp;                                    /* the tension the pluck leaves, let go at once */
    } else {                                              /* a mallet: a raised cosine, shorter when hard */
        v->ex_len = v->ex_n = 3u + (uint32_t)(int32_t)((1.0f - hard * (0.4f + 0.6f * a)) * 70.0f);
        v->ex_amp = v->model == RES_GONG ? (v->bow_max > 0.0f ? 0.15f : 0.9f) * v->amp : (v->bow_max > 0.0f ? 0.08f : 5.0f) * v->amp;
    }
}

void res_init(float *pool)
{
    uint32_t i;
    for (i = 0; i < RES_NV; i++) {
        voice[i].dl = pool + i * RES_POOL;
        voice[i].active = voice[i].down = 0;
        voice[i].rng = 22222u + i * 7919u;
    }
    for (i = 0; i < NDRUM; i++) {
        drum[i].active = 0;
        drum[i].rng = 777u + i * 104729u;
    }
    drum_next = 0u;
    duck = 0.0f;
    duck_fall = 1.0f / (FS * 0.035f);                    /* (half every 35 ms) */
    {
        uint32_t k;
        for (k = 0; k < RES_PARTS; k++) {
            part_vol[k] = 1.0f;
            part_bend[k] = 0.0f;
            part_bendf[k] = 1.0f;
            part_duck[k] = k == 0u || k == RES_KITPART ? 0.0f : 0.3f;
            duck_g0[k] = duck_g1[k] = 1.0f;
            part_sus[k] = 0;
            part_pan[k] = 0.0f;
            part_send[k] = -1.0f;
            part_echo[k] = 0.0f;
            part_spread[k] = 0.0f;
            res_part_reset(k);
            for (i = 0; i < RES_PATCH; i++)
                part[k][i] = 0;
            part[k][R_DECAY] = part[k][R_BRIGHT] = part[k][R_HARD] = part[k][R_LEVEL] = 60;
            part[k][R_OCT] = 2;
            res_sanitize(part[k]);
        }
    }
    age_now = 0u;
    retune = 0;
    for (i = 0; i < 3u; i++)
        dc_x[i] = dc_y[i] = 0.0f;
    dc_x[3] = dc_y[3] = dc_x[4] = dc_y[4] = dc_x[5] = dc_y[5] = dc_x[6] = dc_y[6] = 0.0f;
    {   /* the body: a large gong at a fixed pitch, long and bright, its bloom wide open */
        static const float RATIO[NLINE] = {1.0f, 1.0f / 1.48f, 1.0f / 2.16f};
        const float g = 0.93f, c = -0.4f, f = 49.0f;
        float mean = 0.0f;
        body.dl = pool + RES_NV * RES_POOL;
        for (i = 0; i < RES_POOL; i++)
            body.dl[i] = 0.0f;
        body.model = RES_GONG;
        body.w = 0u;
        body.ex_n = 0u;
        body.e = body.depth = body.vsum = body.bow = body.bow_max = body.bow_tgt = body.press = 0.0f;
        body.bow_rate = 1.0f;
        for (i = 0; i < NLINE; i++) {
            gline_t *l = &body.ln[i];
            float d = FS / f * RATIO[i] - (1.0f - g) / g - 2.0f * (1.0f - c) / (1.0f + c) - 1.0f;
            uint32_t j;
            l->di = (uint32_t)(int32_t)d;
            l->frac = d - (float)l->di;
            l->lp = l->a1x = l->a1y = l->a2x = l->a2y = l->dc = 0.0f;
            for (j = 0; j < NPNF; j++)
                l->pz[j] = l->pa[j] = 0.0f;
            mean += FS / f * RATIO[i];
        }
        body.g = g;
        body.c = c;
        body.rho = loop_gain(mean / (float)NLINE / FS, 9.0f);
        body.bloom = 0.65f;
        body.xin = body_in;
        body_send = 0.0f;
        body_quiet = 1000u;
    }
}

/* ----------------------------------------------------------------- render --- */
static inline float mallet(voice_t *v)                   /* the next sample of the raised cosine */
{
    float ph = (float)(v->ex_len - v->ex_n) / (float)v->ex_len;
    v->ex_n--;
    return (0.5f - 0.5f * fm_cosf(FM_TWO_PI * ph)) * v->ex_amp;
}

static float string_render(voice_t *v, float *out, uint32_t n)
{
    uint32_t i, w = v->w, rng = v->rng, ex = v->ex_n;
    float *dl = v->dl, lp = v->lp, apx = v->apx, apy = v->apy, te = v->e, exl = v->ex_lp, pk = 0.0f;
    const float g = v->g, rho = v->rho, c = v->c, D = v->D, tens = v->tens, exg = v->ex_g, exa = v->ex_amp;
    const float bzd = v->bz;
    float pz = v->env, pa = v->last, dc = v->sdc;
    const float trap = v->trap;
    for (i = 0; i < n; i++) {
        /* a hard pluck stretches the string: tighter, shorter, sharp; and it settles as the stretch is let go */
        float d = D * (1.0f - tens * te), fr, a, x, y;
        uint32_t di = (uint32_t)(int32_t)d, r;
        fr = d - (float)di;                               /* four-point: the high partials are not averaged away */
        r = (w - di) & SM;
        {
            float xm = dl[(r + 1u) & SM], x1 = dl[(r - 1u) & SM], x2 = dl[(r - 2u) & SM];
            a = dl[r];
            x = -fr * (fr - 1.0f) * (fr - 2.0f) * (1.0f / 6.0f) * xm + (fr + 1.0f) * (fr - 1.0f) * (fr - 2.0f) * 0.5f * a
                - (fr + 1.0f) * fr * (fr - 2.0f) * 0.5f * x1 + (fr + 1.0f) * fr * (fr - 1.0f) * (1.0f / 6.0f) * x2;
        }
        y = x + g * (lp - x);
        lp = x;
        x = y * rho;
        y = c * x + apx - c * apy;                        /* stiffness */
        apx = x;
        apy = y;
        x = y;
        if (bzd > 0.0f) {                                 /* the bridge: a passive nonlinear filter, at every level, */
            float z;                                      /* so the high partials are fed for as long as it rings    */
            y = pa * x + pz;
            z = x - pa * y;
            if ((z >= 0.0f) != (pz >= 0.0f))
                pa = z >= 0.0f ? bzd : -bzd;
            pz = z;
            x = y;
        }
        if (ex) {
            uint32_t k = v->ex_len - ex;
            float p = 0.0f;
            if (k < v->ex_w)
                p = 0.5f - 0.5f * fm_cosf(FM_TWO_PI * (float)k / (float)v->ex_w);
            if (k >= v->ex_pos && k - v->ex_pos < v->ex_w)
                p -= 0.5f - 0.5f * fm_cosf(FM_TWO_PI * (float)(k - v->ex_pos) / (float)v->ex_w);
            rng = rng * 1664525u + 1013904223u;
            exl += exg * ((float)(int32_t)rng * (1.0f / 2147483648.0f) - exl);
            x += (p + 0.04f * exl * (p < 0.0f ? -p : p)) * exa;
            ex--;
        }
        dc += trap * (x - dc);                            /* the bridge's mean would build up in the loop */
        x -= dc;
        x += 1e-18f;
        dl[w] = x;
        w = (w + 1u) & SM;
        te *= 0.9995f;                                    /* (45 ms) */
        out[i] += x * 0.8f;
        if (fm_fabsf(x) > pk)
            pk = fm_fabsf(x);
    }
    v->w = w;
    v->rng = rng;
    v->ex_n = ex;
    v->lp = lp;
    v->apx = apx;
    v->apy = apy;
    v->e = te;
    v->ex_lp = exl;
    v->last = pa;
    v->env = pz;
    v->sdc = dc;
    return pk;
}

static float gong_render(voice_t *v, float *out, uint32_t n)
{
    uint32_t i, k, j, w = v->w;
    const float g = v->g, c = v->c, rho = v->rho;
    float e = v->e, depth = v->depth, pk = 0.0f, vs = v->vsum, bow = v->bow, by1 = v->by1, by2 = v->by2, bx1 = v->bx1, bx2 = v->bx2;
    const float trap = v->trap, ba1 = v->ba1, ba2 = v->br * v->br, bb0 = 0.5f - 0.5f * ba2;
    const int bowing = v->bow_max > 0.0f;
    const float drive = fm_minf(1.0f, v->bow_max * 0.4f + 0.6f * v->press), tgt = v->bow_tgt * (0.005f + drive * drive), rate = v->bow_rate;
    gline_t L[NLINE];                                     /* (a copy the delay lines' stores cannot touch) */
    const int still = v->depth < 0.006f && v->bloom * fm_minf(1.0f, v->e * 1.5f) < 0.006f && !v->ex_n;
    float *const dl0 = v->dl, *const dl1 = v->dl + (GM + 1u), *const dl2 = v->dl + 2u * (GM + 1u);
    for (k = 0; k < NLINE; k++)
        L[k] = v->ln[k];
    for (i = 0; i < n; i++) {
        float x[NLINE], s = 0.0f, in = v->ex_n ? mallet(v) : 0.0f;
        if (v->xin)
            in += v->xin[i];
        if (bowing) {                                     /* a driver on the gong (an e-bow's kind): it feeds the gong its */
            float k = 0.06f * (bow - e) / (bow + 1e-4f);    /* own motion back until it is as loud as the bow asks, so the   */
            float by = bb0 * (vs - bx2) - ba1 * by1 - ba2 * by2;
            bx2 = bx1;
            bx1 = vs;
            by2 = by1;
            by1 = by;
            in += (k < 0.0f ? 0.0f : k) * by;             /* bloom can be held open, and leaned into                        */
            bow += (tgt - bow) * rate;
        }
        for (k = 0; k < NLINE; k++) {
            gline_t *l = &L[k];
            float *dl = k == 0u ? dl0 : k == 1u ? dl1 : dl2;
            uint32_t r = (w - l->di) & GM;
            float a = dl[r], y, z;
            y = a + l->frac * (dl[(r - 1u) & GM] - a);
            l->lp += g * (y - l->lp);
            y = l->lp;
            a = c * y + l->a1x - c * l->a1y;              /* two dispersion allpasses */
            l->a1x = y;
            l->a1y = a;
            y = c * a + l->a2x - c * l->a2y;
            l->a2x = a;
            l->a2y = y;
            a = y;
            if (still) {                                  /* a quiet gong's filters do nothing but hold a sample each */
                for (j = 0; j < NPNF; j++) {
                    y = l->pz[j];
                    l->pz[j] = a;
                    a = y;
                }
            } else {
                for (j = 0; j < NPNF; j++) {              /* the passive nonlinear filters: allpasses whose   */
                    y = l->pa[j] * a + l->pz[j];          /* coefficient goes with the sign of their state,   */
                    z = a - l->pa[j] * y;                 /* changed as the state passes zero                 */
                    if ((z >= 0.0f) != (l->pz[j] >= 0.0f))
                        l->pa[j] = z >= 0.0f ? depth : -depth;
                    l->pz[j] = z;
                    a = y;
                }
            }
            l->dc += trap * (a - l->dc);               /* (the bow's steady push is not let round the loop) */
            x[k] = fm_clampf(a - l->dc, -4.0f, 4.0f);
            s += x[k];
        }
        s *= 2.0f / (float)NLINE;
        for (k = 0; k < NLINE; k++)                       /* the junction: lossless, every loop into every other */
            v->dl[k * (GM + 1u) + (w & GM)] = (s - x[k]) * rho + in + 1e-18f;
        w++;
        s *= 0.5f;
        vs = s;
        e += 0.001f * (s * s * 14.0f - e);
        depth = still ? 0.0f : v->bloom * (e > 1.0f ? 1.0f : e);
        s *= 2.4f;         /* louder: more nonlinear, so the bloom follows the stroke */
        out[i] += s;
        if (fm_fabsf(s) > pk)
            pk = fm_fabsf(s);
    }
    for (k = 0; k < NLINE; k++)
        v->ln[k] = L[k];
    v->w = w;
    v->e = e;
    v->depth = depth;
    v->vsum = vs;
    v->bow = bow;
    v->by1 = fm_flush(by1);
    v->by2 = fm_flush(by2);
    v->bx1 = bx1;
    v->bx2 = bx2;
    return pk;
}

static float bowl_render(voice_t *v, float *out, uint32_t n)
{
    uint32_t i, k, w = v->w;
    float vsum = v->vsum, bow = v->bow, pk = 0.0f;
    /* the bow's speed: the patch's, and more as the key is leaned on (louder) */
    const float tgt = v->bow_tgt * (0.03f + 0.2f * fm_minf(0.85f, v->bow_max * 0.5f + 0.4f * v->press)), rate = v->bow_rate,
                slope = 5.0f;
    const int bowing = v->bow_max > 0.0f;
    if (!bowing) {
        /* Struck, the modes know nothing of each other: each is run through the whole block on its own (its state in
         * registers, not fetched and put back every sample), and one that has rung out is not run at all. */
        static float scratch[2][2][256];                  /* (not on the stack: the second core's is small) */
        float *const ex = scratch[(uint32_t)(v - voice) & 1u][0], *const acc = scratch[(uint32_t)(v - voice) & 1u][1];
        const int struck = v->ex_n != 0u;
        for (i = 0; i < n; i++) {
            ex[i] = v->ex_n ? mallet(v) : 0.0f;
            acc[i] = 0.0f;
        }
        for (k = 0; k < NBAND; k++) {
            band_t *q = &v->bd[k];
            float *dl = v->dl + k * (BM + 1u);
            const float frac = q->frac, g = q->g, b0 = q->b0, a1 = q->a1, a2 = q->a2;
            float z1 = q->z1, z2 = q->z2, bp = 0.0f;
            const uint32_t di = q->di;
            uint32_t ww = w;
            if (!q->on || (q->asleep && !struck))
                continue;
            for (i = 0; i < n; i++, ww++) {
                uint32_t r = (ww - di) & BM;
                float d = dl[r], x, y;
                d += frac * (dl[(r - 1u) & BM] - d);
                x = ex[i] + g * d;
                y = b0 * x + z1;
                z1 = z2 - a1 * y;
                z2 = -b0 * x - a2 * y;
                dl[ww & BM] = y + 1e-18f;
                acc[i] += y;
                bp = fm_maxf(bp, y < 0.0f ? -y : y);
            }
            q->z1 = z1;
            q->z2 = z2;
            if (bp < 1e-6f && !struck) {                  /* rung out: its line cleared, so waking finds nothing stale */
                q->asleep = 1;
                q->z1 = q->z2 = 0.0f;
                for (i = 0; i <= BM; i++)
                    dl[i] = 0.0f;
            } else {
                q->asleep = 0;
            }
        }
        for (i = 0; i < n; i++) {
            out[i] += acc[i];
            pk = fm_maxf(pk, acc[i] < 0.0f ? -acc[i] : acc[i]);
        }
        v->w = w + n;
        return pk;
    }
    {
        band_t B[NBAND];                                  /* (a copy the delay lines' stores cannot touch) */
        for (k = 0; k < NBAND; k++)
            B[k] = v->bd[k];
        for (i = 0; i < n; i++) {
            float ex, sum = 0.0f;
            {                                             /* the bow: friction falls as the surface slips under it */
                float in = bow - vsum, s = (in + 0.001f) * slope, t = fm_fabsf(s) + 0.75f, r;
                t *= t;
                r = 1.0f / (t * t);
                ex = in * (r > 1.0f ? 1.0f : r);
                bow += (tgt - bow) * rate;
            }
            if (v->ex_n)
                ex += mallet(v);
            vsum = 0.0f;
            for (k = 0; k < NBAND; k++) {
                band_t *q = &B[k];
                float *dl = v->dl + k * (BM + 1u);
                uint32_t r;
                float d, x, y;
                if (!q->on)
                    continue;
                r = (w - q->di) & BM;
                d = dl[r];
                d += q->frac * (dl[(r - 1u) & BM] - d);
                x = ex + q->g * d;
                y = q->b0 * x + q->z1;
                q->z1 = q->z2 - q->a1 * y;
                q->z2 = -q->b0 * x - q->a2 * y;
                dl[w & BM] = y + 1e-18f;
                vsum += d * q->vw;                       /* the bow feels the low modes most */
                sum += y;
            }
            w++;
            sum *= 2.6f;
            out[i] += sum;
            if (fm_fabsf(sum) > pk)
                pk = fm_fabsf(sum);
        }
        for (k = 0; k < NBAND; k++) {
            v->bd[k].z1 = B[k].z1;
            v->bd[k].z2 = B[k].z2;
        }
    }
    v->w = w;
    v->vsum = vsum;
    v->bow = bow;
    return pk;
}

/* ------------------------------------------------------------------ drums --- */
static void drum_start(const uint8_t *p, uint32_t slot, uint32_t note, uint32_t vel, uint32_t bus, const res_lock_t *lk)
{
    drum_t *d = &drum[0];
    uint32_t i;
    float a = (float)vel * (1.0f / 127.0f), pa = (float)p[R_A] * (1.0f / 99.0f), pb = (float)p[R_B] * (1.0f / 99.0f);
    float pc = (float)p[R_C] * (1.0f / 99.0f), hard = (float)p[R_HARD] * (1.0f / 99.0f);
    for (i = 0; i < NDRUM; i++)                           /* the same sound again takes its voice; else a free one, */
        if (drum[i].active && drum[i].slot == slot && drum[i].bus == bus && drum[i].f == 440.0f * fm_exp2f(((float)note - 69.0f) * (1.0f / 12.0f)))
            break;
    if (i == NDRUM)
        for (i = 0; i < NDRUM; i++)
            if (!drum[i].active)
                break;
    if (i == NDRUM)                                       /* else the next in turn */
        i = drum_next++ % NDRUM;
    d = &drum[i];
    d->active = 1;
    d->slot = (uint8_t)slot;
    d->bus = (uint8_t)bus;
    d->f = 440.0f * fm_exp2f(((float)note - 69.0f) * (1.0f / 12.0f));
    d->ph = d->ph2 = 0.0f;
    d->ov = 0.8f * (float)p[R_BRIGHT] * (1.0f / 99.0f);
    d->bend = 8.0f * pa * pa;
    d->ea = d->ep = d->en = 1.0f;
    d->da = fm_exp2f(-9.966f / (FS * 0.02f * fm_exp2f((float)p[R_DECAY] * (7.3f / 99.0f))));
    d->dp = fm_exp2f(-9.966f / (FS * (0.012f + 0.1f * (1.0f - hard))));
    d->dn = fm_exp2f(-9.966f / (FS * 0.01f * fm_exp2f((float)p[R_D] * (7.0f / 99.0f))));
    {   /* the noise: a band two octaves wide about the colour, 200 Hz .. 18 kHz (a hat is not all air, a snare has a crack) */
        float fc = 200.0f * fm_exp2f(pc * 6.5f);
        d->nc = 1.0f - fm_exp2f(-9.0647f * 0.5f * fc / FS);              /* (2 pi / ln 2) */
        d->ncl = 1.0f - fm_exp2f(-9.0647f * fm_minf(1.5f * fc, 16000.0f) / FS);
    }
    d->nlp = d->nl1 = d->nl2 = d->clp = 0.0f;
    d->ratio = slot < 12u ? 1.593f : 2.0f;                /* a drum's second mode; a played patch's octave (a bass wants it) */
    d->namt = pb * 1.4f;
    d->tamt = 1.0f - pb;
    d->amp = a * a * 1.3f * level_gain(p[R_LEVEL]) * part_vol[slot < 12u ? RES_KITPART : slot - 12u];
    d->send = (float)p[R_SPACE] * (1.0f / 99.0f);
    if (slot < 12u)
        d->send *= part_send[RES_KITPART] < 0.0f ? 1.0f : part_send[RES_KITPART] * 2.0f;
    else if (part_send[slot - 12u] >= 0.0f)
        d->send = part_send[slot - 12u];
    if (lk && lk->space >= 0)                             /* a locked note: its own room and pan */
        d->send = (float)(lk->space > 127 ? 127 : lk->space) * (1.0f / 127.0f);
    d->long_ = p[R_DECAY] > 70u;
    {
        float pan = slot < 12u ? KITPAN[slot] + part_pan[RES_KITPART] : part_pan[slot - 12u];
        if (lk && lk->pan >= 0)
            pan = (slot < 12u ? KITPAN[slot] : 0.0f) + fm_clampf(((float)lk->pan - 64.0f) * (1.0f / 63.0f), -1.0f, 1.0f);
        d->pl = fm_clampf(1.0f - pan, 0.0f, 1.0f);
        d->pr = fm_clampf(1.0f + pan, 0.0f, 1.0f);
    }
    d->click = hard * hard * 0.6f * (1.0f - pb);         /* the beater: two milliseconds of noise on a drum that has a tone */
    d->flam = slot == 3u ? 3u : 0u;                       /* the clap: four hands, not quite together */
    d->t = 0u;
    d->note = (uint8_t)note;
    d->held = slot >= 12u ? 1u : 0u;
    if (slot == 0u)
        {   /* the kick: the other parts give way for a moment, by as much as it is hit (as a compressor keyed by the kick
         * would: a soft kick moves them little) */
            float k = (float)vel * (1.0f / 127.0f);
            k *= k;
            if (k > duck)
                duck = k;
        }
}

#ifdef BLOOM_PROF
uint32_t res_prof[4];               /* ticks in the first half's strings, gongs and bowls */
#endif
static float part_pk[2][RES_PARTS];                     /* each part's loudest voice this block, a row a half (a core) */

static void drums_render(float *a, float *b, float *br, float *c, uint32_t n, uint32_t half, uint32_t sel)
{   /* added: bus 0 into a, else into b, br and c. The drums of one half (even or odd), as the voices are: a core each.
     * A drum that is all noise does not turn its sines, and one whose noise has died does not make any. */
    uint32_t k, i;
    for (k = half & 1u; k < NDRUM; k += 2u) {
        drum_t *d = &drum[k];
        float ph = d->ph, ph2 = d->ph2, ea = d->ea, ep = d->ep, en = d->en, nlp = d->nlp, nl1 = d->nl1, nl2 = d->nl2, clp = d->clp;
        const float dk = d->slot >= 12u ? 1.0f - fm_minf(1.0f, 1.5f * part_duck[d->slot - 12u]) * duck : 1.0f, amp = d->amp * dk;
        const float f0 = d->f * (1.0f / FS) * (d->slot >= 12u ? part_bendf[d->slot - 12u] : 1.0f), bend = d->bend, ratio = d->ratio, ov = d->ov * d->tamt, tamt = d->tamt, namt = d->namt * 1.6f;
        const float nc = d->nc, ncl = d->ncl, da = d->da, dp = d->dp, dn = d->dn, click = d->click * 1.6f * (1.0f / 160.0f);
        const float pl = d->pl * amp, pr = d->pr * amp, sd = d->send * amp;
        const int tone = tamt * ea > 5e-5f, tone2 = tone && ov > 1e-4f;
        uint32_t rng = d->rng, tt = d->t, flam = d->flam;
        float *o0 = d->bus == 0u ? a : b;
        if (!d->active || (sel < RES_PARTS && (d->slot < 12u ? RES_KITPART : d->slot - 12u) != sel))   /* (sel: one part's, or all) */
            continue;
        {                                                 /* (the screen's: about how loud it is) */
            const float lv = amp * fm_maxf(ea * tamt, en * namt);
            float *pk = &part_pk[half & 1u][d->slot < 12u ? RES_KITPART : d->slot - 12u];
            if (lv > *pk)
                *pk = lv;
        }
        for (i = 0; i < n; i++) {
            float x = 0.0f;
            if (tone) {
                float fc = f0 * (1.0f + bend * ep);
                ph += fc;
                ph -= (float)(int32_t)ph;
                x = fm_sin_turns(ph) * tamt;
                if (tone2) {
                    ph2 += fc * ratio;
                    ph2 -= (float)(int32_t)ph2;
                    x += ov * fm_sin_turns(ph2);
                }
                x *= ea;
            }
            if (flam || tt < 160u || en * namt > 5e-5f) {
                float nz;
                rng = rng * 1664525u + 1013904223u;
                nz = (float)(int32_t)rng * (1.0f / 2147483648.0f);
                nlp += nc * (nz - nlp);
                nl1 += ncl * (nz - nlp - nl1);
                nl2 += ncl * (nl1 - nl2);
                x += nl2 * en * namt;
                if (tt < 160u) {                          /* the beater (below 3 kHz: a thud, not a hiss) */
                    clp += 0.35f * (nz - clp);
                    x += clp * click * (float)(160u - tt);
                }
                if (flam && tt == 420u * (4u - flam)) {   /* the clap's hands (every 9.5 ms) */
                    en = 1.0f;
                    flam--;
                }
            }
            tt++;
            ea *= da;
            ep *= dp;
            en *= dn;
            if (d->bus == 0u) {
                o0[i] += x * amp;
            } else {
                b[i] += x * pl;
                br[i] += x * pr;
                c[i] += x * sd;
            }
        }
        d->ph = ph;
        d->ph2 = ph2;
        d->ea = ea;
        d->ep = ep;
        d->en = en;
        d->nlp = fm_flush(nlp);
        d->nl1 = fm_flush(nl1);
        d->nl2 = fm_flush(nl2);
        d->clp = clp;
        d->rng = rng;
        d->t = tt;
        d->flam = (uint8_t)flam;
        if (ea * d->tamt < 2e-4f && en * d->namt < 2e-4f && !flam)
            d->active = 0;
    }
}

/* ------------------------------------------------------------------ notes --- */
const uint8_t *res_kit_patch(uint32_t slot) { return KIT[slot % 12u]; }

const uint8_t *res_part_patch_now(uint32_t prt) { return part[prt < RES_PARTS ? prt : 0u]; }

void res_part_note_on(uint32_t prt, uint32_t note, uint32_t vel) { res_part_note_on_with(prt, note, vel, 0); }

void res_part_note_on_with(uint32_t prt, uint32_t note, uint32_t vel, const res_lock_t *lk)
{
    uint32_t i, pick = 0, best = 0xFFFFFFFFu, load[2] = {0u, 0u}, kit = 0u;
    const uint8_t *pp;
    int cls = 3;
    note &= 127u;
    vel &= 127u;
    prt = prt < RES_PARTS ? prt : 0u;
    pp = part[prt];
    if (lk && prt != RES_KITPART && pp[R_MODEL] < RES_KIT && lk->sound[R_MODEL] < RES_KIT)
        pp = lk->sound;                                   /* a locked note of a sound: the patch it brings */
    if (prt != RES_KITPART && pp[R_MODEL] == RES_TAPE)
        return;
    if (prt == RES_KITPART || pp[R_MODEL] == RES_KIT) {   /* the kit: the note's pitch class is the sound */
        uint32_t slot = note % 12u;
        pp = KIT[slot];
        if (lk && prt == RES_KITPART && lk->sound[R_MODEL] < RES_KIT)
            pp = lk->sound;                               /* a locked drum of the kit: the drum it brings */
        kit = 1u;
        if (slot == 6u)                                   /* the closed hat stops the open one */
            for (i = 0; i < NDRUM; i++)
                if (drum[i].active && drum[i].slot == 10u)
                    drum[i].dn = drum[i].dn < 0.995f ? drum[i].dn : 0.995f;
        if (pp[R_MODEL] == RES_DRUM) {
            drum_start(pp, slot, pp[KIT_NOTE], vel, 1u, lk);
            return;
        }
        note = pp[KIT_NOTE];
    } else if (pp[R_MODEL] == RES_DRUM) {
        drum_start(pp, 12u + prt, note, vel, prt ? 1u : 0u, lk);
        return;
    }
    for (i = 0; i < RES_NV; i++)
        load[i & 1u] += voice[i].active;
    for (i = 0; i < RES_NV; i++) {
        voice_t *v = &voice[i];
        /* a free voice of the half (the core) with less to do, then the oldest released, then the oldest */
        int c = !v->active ? 0 : !v->down ? 1 : 2;
        uint32_t key = c ? v->age : load[i & 1u];
        if (!lk && v->active && v->note == note && v->pp == pp && v->model == pp[R_MODEL]) {   /* struck again as it rings */
            voice_strike(v, vel);
            return;
        }
        if (c < cls || (c == cls && key < best)) {
            cls = c;
            best = key;
            pick = i;
        }
    }
    if (lk) {                                             /* its patch kept with the voice: the part's may change under it */
        voice_t *v = &voice[pick];
        for (i = 0; i < RES_PATCH; i++)
            v->own[i] = pp[i];
        voice_start(v, v->own, prt, kit, note, vel);
        if (lk->pan >= 0)
            v->lk |= 1u, v->lpan = fm_clampf(((float)lk->pan - 64.0f) * (1.0f / 63.0f), -1.0f, 1.0f);
        if (lk->space >= 0)
            v->lk |= 2u, v->lsend = (float)(lk->space > 127 ? 127 : lk->space) * (1.0f / 127.0f);
        if (lk->echo >= 0)
            v->lk |= 4u, v->lecho = (float)(lk->echo > 127 ? 127 : lk->echo) * (1.0f / 127.0f);
        return;
    }
    voice_start(&voice[pick], pp, prt, kit, note, vel);
}

/* A long drum played from the keys is a bass (808 BASS rings three seconds): let ring, a line of them is one boom.
 * So a drum whose DECAY is past 70 is damped when its key is let go (gone in 40 ms); a shorter one, a drum, rings out. */
static void drum_release(drum_t *d)
{
    d->held = 0;
    if (d->long_) {
        const float rel = fm_exp2f(-9.966f / (FS * 0.04f));
        if (d->da > rel)
            d->da = rel;
    }
}

void res_part_note_off(uint32_t prt, uint32_t note)
{
    uint32_t i;
    if (prt < RES_PARTS)
        for (i = 0; i < NDRUM; i++)
            if (drum[i].active && drum[i].held == 1u && drum[i].slot == 12u + prt && drum[i].note == (note & 127u)) {
                if (part_sus[prt])
                    drum[i].held = 2u;
                else
                    drum_release(&drum[i]);
            }
    for (i = 0; i < RES_NV; i++)
        if (voice[i].active && voice[i].down && !voice[i].kit && voice[i].part == prt && voice[i].note == (note & 127u)) {
            if (prt < RES_PARTS && part_sus[prt]) {       /* the pedal holds it */
                voice[i].sus = 1;
                continue;
            }
            voice[i].down = 0;
            voice_tune(&voice[i]);                        /* the string's damper, the bow lifted */
        }
}

void res_part_sustain(uint32_t prt, int on)              /* the sustain pedal: notes let go under it ring until it is */
{
    uint32_t i;
    if (prt >= RES_PARTS)
        return;
    part_sus[prt] = (uint8_t)(on != 0);
    if (on)
        return;
    for (i = 0; i < RES_NV; i++)
        if (voice[i].active && voice[i].sus && voice[i].part == prt) {
            voice[i].sus = 0;
            voice[i].down = 0;
            voice_tune(&voice[i]);
        }
    for (i = 0; i < NDRUM; i++)
        if (drum[i].active && drum[i].held == 2u && drum[i].slot == 12u + prt)
            drum_release(&drum[i]);
}

void res_part_bend(uint32_t prt, float semitones)        /* pitch bend: heard from the next block, on sounding notes too */
{
    if (prt >= RES_PARTS || prt == RES_KITPART)
        return;
    part_bend[prt] = fm_clampf(semitones, -24.0f, 24.0f);
    part_bendf[prt] = fm_exp2f(part_bend[prt] * (1.0f / 12.0f));
    retune = 1;
}

void res_part_duck(uint32_t prt, uint32_t v)             /* how far a part steps back under the kit's kick, 0..127 */
{
    if (prt < RES_PARTS && prt != RES_KITPART)
        part_duck[prt] = (float)(v > 127u ? 127u : v) * (1.0f / 127.0f);
}

void res_duck_time(uint32_t v)                           /* how long it takes to come back, 0..127: half every 15 ms .. 340 ms */
{
    duck_fall = 1.0f / (FS * 0.015f * fm_exp2f((float)(v > 127u ? 127u : v) * (4.5f / 127.0f)));
}

void res_part_pressure(uint32_t prt, uint32_t note, float amount)
{
    uint32_t i;
    for (i = 0; i < RES_NV; i++)
        if (voice[i].active && voice[i].down && voice[i].part == prt && (note > 127u || voice[i].note == note))
            voice[i].press = fm_clampf(amount, 0.0f, 1.0f);
}

void res_note_on(uint32_t note, uint32_t vel) { res_part_note_on(0u, note, vel); }
void res_note_off(uint32_t note) { res_part_note_off(0u, note); }
void res_pressure(uint32_t note, float amount) { res_part_pressure(0u, note, amount); }

void res_all_off(void)
{
    uint32_t i;
    for (i = 0; i < RES_NV; i++)
        voice[i].active = voice[i].down = 0;
    for (i = 0; i < NDRUM; i++)
        drum[i].active = 0;
}

float res_part_level(uint32_t prt)
{
    return prt < RES_PARTS ? fm_maxf(part_pk[0][prt], part_pk[1][prt]) : 0.0f;
}

uint32_t res_part_model(uint32_t prt)
{
    return prt == 0u ? patch[R_MODEL] : prt < RES_KITPART ? part[prt][R_MODEL] : RES_KIT;
}

uint32_t res_active(void)
{
    uint32_t i, n = 0;
    for (i = 0; i < RES_NV; i++)
        n += voice[i].active;
    for (i = 0; i < NDRUM; i++)
        n += drum[i].active;
    return n;
}

void res_sanitize(uint8_t *p)
{
    uint32_t i;
    if (p[R_MODEL] >= RES_MODELS)
        p[R_MODEL] = RES_STRING;
    for (i = 1; i < R_PARAMS; i++)
        if (p[i] > 99u)
            p[i] = 99u;
    if (p[R_OCT] > 4u)
        p[R_OCT] = 2u;
    for (i = R_PARAMS; i < RES_NAME; i++)
        p[i] = 0;
    for (i = RES_NAME; i < RES_PATCH; i++)
        if (p[i] < 32u || p[i] > 126u)
            p[i] = ' ';
}

void res_part_patch(uint32_t prt, const uint8_t *p)
{
    uint32_t i;
    if (prt >= RES_PARTS)
        return;
    for (i = 0; i < RES_NV; i++)                          /* (a kit's or a drum's patch has no values for a ringing voice) */
        if (voice[i].active && voice[i].pp == part[prt] && p[R_MODEL] != voice[i].model)
            voice[i].active = voice[i].down = 0;
    for (i = 0; i < RES_PATCH; i++)
        part[prt][i] = p[i];
    res_sanitize(part[prt]);
    retune = 1;
}

void res_patch(const uint8_t *p) { res_part_patch(0u, p); }

void res_part_pan(uint32_t prt, uint32_t v)              /* MIDI pan, 0..127: 64 the middle. Heard from the next note */
{
    if (prt < RES_PARTS)
        part_pan[prt] = fm_clampf(((float)v - 64.0f) * (1.0f / 63.0f), -1.0f, 1.0f);
}

void res_part_send(uint32_t prt, int v)
{
    if (prt < RES_PARTS)
        part_send[prt] = v < 0 ? -1.0f : (float)(v > 127 ? 127 : v) * (1.0f / 127.0f);
}

void res_part_spread(uint32_t prt, uint32_t v)
{
    if (prt < RES_KITPART)
        part_spread[prt] = (float)(v > 127u ? 127u : v) * (1.0f / 127.0f);
}

void res_part_colour(uint32_t prt, uint32_t what, uint32_t v)
{
    if (prt < RES_PARTS && what < RES_COL_N) {
        col[prt].cc[what] = (uint8_t)(v > 127u ? 127u : v);
        colour_set(prt);
    }
}

void res_part_clean(uint32_t prt, int on)
{
    if (prt > 0u && prt < RES_PARTS) {
        col[prt].clean = on ? 1u : 0u;
        colour_set(prt);
    }
}

void res_part_reset(uint32_t prt)
{
    if (prt < RES_PARTS) {
        col[prt].cc[RES_COL_CUT] = 127;
        col[prt].cc[RES_COL_RES] = col[prt].cc[RES_COL_MODE] = col[prt].cc[RES_COL_CRUSH] = col[prt].cc[RES_COL_DRIVE] = 0;
        col[prt].clean = 0;
        colour_set(prt);
    }
}

void res_part_echo(uint32_t prt, uint32_t v)
{
    if (prt < RES_KITPART)
        part_echo[prt] = (float)(v > 127u ? 127u : v) * (1.0f / 127.0f);
}

void res_part_volume(uint32_t prt, uint32_t v)           /* MIDI volume, 0..127: 100 is the patch's own level */
{
    if (prt >= RES_PARTS)
        return;
    part_vol[prt] = (float)(v * v) * (1.0f / 10000.0f);
    retune = 1;
}

void res_patch_byte(uint32_t at, uint8_t v)
{
    uint32_t i;
    if (at >= RES_PATCH)
        return;
    if (at == R_MODEL)
        for (i = 0; i < RES_NV; i++)
            if (voice[i].active && voice[i].pp == patch)
                voice[i].active = voice[i].down = 0;
    patch[at] = v;
    res_sanitize(patch);
    retune = 1;
}

void res_begin(void)                                     /* before the halves: the patch's changes, on one core */
{
    uint32_t i;
    for (i = 0; i < RES_PARTS; i++) {                    /* each part's gain under the kick, from where it was to where it is */
        duck_g0[i] = duck_g1[i];
        duck_g1[i] = 1.0f - part_duck[i] * duck;
    }
    if (!retune)
        return;
    for (i = 0; i < RES_NV; i++)
        if (voice[i].active) {
            voice_tune(&voice[i]);
            voice[i].gain = level_gain(voice[i].pp[R_LEVEL]) * part_vol[voice[i].kit ? RES_KITPART : voice[i].part];
            voice[i].send = (float)voice[i].pp[R_SPACE] * (1.0f / 99.0f);
        }
    retune = 0;
}

void res_render_half(res_bus_t *bus, uint32_t n, uint32_t half)   /* the voices of one half (0 or 1), written */
{
    static float tmp[2][256];
    float *t = tmp[half & 1u];
    uint32_t i, s;
    for (s = 0; s < n; s++)
        bus->a[s] = bus->b[s] = bus->c[s] = bus->d[s] = bus->e[s] = bus->x[s] = bus->y[s] = 0.0f;
    for (s = 0; s < RES_PARTS; s++)
        part_pk[half & 1u][s] = 0.0f;
    for (i = half & 1u; i < RES_NV; i += 2u) {
        voice_t *v = &voice[i];
        float pk;
        if (!v->active)
            continue;
        for (s = 0; s < n; s++)
            t[s] = 0.0f;
#ifdef BLOOM_PROF
        {
            extern uint32_t plat_ticks24(void);
            const uint32_t t0_ = plat_ticks24();
            pk = v->model == RES_STRING ? string_render(v, t, n)
                 : v->model == RES_GONG ? gong_render(v, t, n) : bowl_render(v, t, n);
            if (!(half & 1u))
                res_prof[v->model == RES_STRING ? 0 : v->model == RES_GONG ? 1 : 2] += plat_ticks24() - t0_;
        }
#else
        pk = v->model == RES_STRING ? string_render(v, t, n)
             : v->model == RES_GONG ? gong_render(v, t, n) : bowl_render(v, t, n);
#endif
        if (pk * v->gain > part_pk[half & 1u][v->kit ? RES_KITPART : v->part])
            part_pk[half & 1u][v->kit ? RES_KITPART : v->part] = pk * v->gain;
        if (col[v->kit ? RES_KITPART : v->part].on)
            colour_run(&col[v->kit ? RES_KITPART : v->part], v->cs, t, n);
        if (!v->kit && (duck_g0[v->part] < 1.0f || duck_g1[v->part] < 1.0f)) {   /* under the kick */
            const float g0 = duck_g0[v->part], dg = (duck_g1[v->part] - g0) / (float)n;
            for (s = 0; s < n; s++)
                t[s] *= g0 + dg * (float)s;
        }
        if (v->part == 0u && !v->kit) {                   /* the panel's part: through every effect */
            for (s = 0; s < n; s++)
                bus->a[s] += t[s] * v->gain;
        } else {                                          /* the others: beside them, and into the room as their patch asks */
            uint32_t pt = v->kit ? RES_KITPART : v->part;
            float g = v->gain, ge = g * (v->lk & 4u ? v->lecho : part_echo[pt]);
            float gs = g * (v->lk & 2u ? v->lsend : v->kit ? v->send * (part_send[pt] < 0.0f ? 1.0f : part_send[pt] * 2.0f) : part_send[pt] < 0.0f ? v->send : part_send[pt]);
            float pan = v->kit ? KITPAN[8] + (v->lk & 1u ? v->lpan : part_pan[RES_KITPART]) : (v->lk & 1u ? v->lpan : part_pan[v->part]) + part_spread[v->part] * SPREAD[v->note % 7u];
            float gl = g * fm_clampf(1.0f - pan, 0.0f, 1.0f), gr = g * fm_clampf(1.0f + pan, 0.0f, 1.0f);
            float *const ol = col[pt].clean ? bus->x : bus->b, *const orr = col[pt].clean ? bus->y : bus->d;
            for (s = 0; s < n; s++) {
                ol[s] += t[s] * gl;
                orr[s] += t[s] * gr;
                bus->c[s] += t[s] * gs;
            }
            if (ge > 0.0f)
                for (s = 0; s < n; s++)
                    bus->e[s] += t[s] * ge;
        }
        if (pk < 2e-4f && !v->ex_n && !(v->down && v->model != RES_STRING && v->bow_max > 0.0f)) {
            if (++v->quiet > 40u)                         /* quiet for a quarter second: free */
                v->active = v->down = 0;
        } else {
            v->quiet = 0u;
        }
    }
    if (!col_any) {
        drums_render(bus->a, bus->b, bus->d, bus->c, n, half, RES_PARTS);
    } else {                                              /* a part's drums on their own, coloured, then to where the part goes */
        static float dt[2][3][256], dst[2][RES_PARTS][3][4];
        float *tb = dt[half & 1u][0], *tr = dt[half & 1u][1], *tc = dt[half & 1u][2];
        uint32_t p, q;
        for (p = 0; p < RES_PARTS; p++) {
            const colour_t *c = &col[p];
            float *ol = c->clean ? bus->x : bus->b, *orr = c->clean ? bus->y : bus->d;
            if (!c->on && !c->clean) {
                drums_render(bus->a, bus->b, bus->d, bus->c, n, half, p);
                continue;
            }
            for (s = 0; s < n; s++)
                tb[s] = tr[s] = tc[s] = 0.0f;
            drums_render(tb, tb, tr, tc, n, half, p);     /* (the panel's part has only the one bus) */
            if (c->on) {
                /* a drum is made at its part's level, a string before it: the drive must not change with the level,
                 * so the level is taken off around it */
                const float pv = part_vol[p], up = (c->on & 4u) && pv > 1e-4f ? 1.0f / pv : 1.0f, down = up != 1.0f ? pv : 1.0f;
                for (q = 0; q < 3u; q++) {
                    float *b = dt[half & 1u][q];
                    if (up != 1.0f)
                        for (s = 0; s < n; s++)
                            b[s] *= up;
                    colour_run(c, dst[half & 1u][p][q], b, n);
                    if (up != 1.0f)
                        for (s = 0; s < n; s++)
                            b[s] *= down;
                }
            }
            if (p == 0u)
                ol = bus->a;
            for (s = 0; s < n; s++) {
                ol[s] += tb[s];
                bus->c[s] += tc[s];
            }
            if (p != 0u)
                for (s = 0; s < n; s++)
                    orr[s] += tr[s];
        }
    }
}

static void dc_block(float *x, uint32_t n, uint32_t k)   /* the bridge's and the bow's mean: taken off */
{
    uint32_t s;
    float xx = dc_x[k], yy = dc_y[k];
    for (s = 0; s < n; s++) {
        yy = x[s] - xx + 0.9985f * yy;
        xx = x[s];
        x[s] = yy;
    }
    dc_x[k] = xx;
    dc_y[k] = fm_flush(yy);
}

void res_finish(res_bus_t *bus, const res_bus_t *other, uint32_t n)   /* the halves summed into bus; the body, the drums */
{
    uint32_t s;
    float send = patch[R_MODEL] == RES_STRING ? (float)patch[R_D] * (1.0f / 99.0f) : 0.0f, pk = 0.0f;
    send *= send * 0.4f;
    for (s = 0; s < n; s++) {
        bus->a[s] += other->a[s];
        bus->b[s] += other->b[s];
        bus->d[s] += other->d[s];
        bus->c[s] += other->c[s];
        bus->e[s] += other->e[s];
        bus->x[s] += other->x[s];
        bus->y[s] += other->y[s];
    }
    if (send > 0.0f || body_quiet < 400u) {               /* the body: fed by the panel's part, heard beside it */
        float step = (send - body_send) / (float)(n ? n : 1u);
        for (s = 0; s < n; s++) {
            body_send += step;
            body_in[s] = bus->a[s] * body_send;
            body_out[s] = 0.0f;
        }
        pk = gong_render(&body, body_out, n);
        body_quiet = pk < 2e-4f ? body_quiet + 1u : 0u;
        for (s = 0; s < n; s++)
            bus->a[s] += body_out[s] * level_gain(patch[R_LEVEL]);
    }
    duck *= fm_exp2f(-(float)n * duck_fall);
    dc_block(bus->a, n, 0u);
    dc_block(bus->b, n, 1u);
    dc_block(bus->c, n, 2u);
    dc_block(bus->d, n, 3u);
    dc_block(bus->e, n, 4u);
    dc_block(bus->x, n, 5u);
    dc_block(bus->y, n, 6u);
}

void res_render(float *out, uint32_t n)                  /* one core, every part in one: n <= 256 */
{
    static res_bus_t mine, other;
    uint32_t s;
    res_begin();
    res_render_half(&mine, n, 0u);
    res_render_half(&other, n, 1u);
    res_finish(&mine, &other, n);
    for (s = 0; s < n; s++)
        out[s] = mine.a[s] + 0.5f * (mine.b[s] + mine.d[s] + mine.x[s] + mine.y[s]);
}
