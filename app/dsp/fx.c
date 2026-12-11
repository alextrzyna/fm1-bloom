/* SPDX-License-Identifier: MPL-2.0 */
/* The effects: see fx.h. */
#include "fx.h"
#include "fastmath.h"

#define FS 44117.6f
#define NL 8u
static const uint16_t LEN[NL] = {1009u, 1327u, 1699u, 2083u, 2473u, 2909u, 3407u, 3989u};
static const uint16_t APLEN[2] = {211u, 347u};

static struct {
    /* chorus */
    float *cho;
    uint32_t cw;
    float cph[2], camt, camt_t;
    /* fracture */
    int16_t *dl;
    uint32_t dw;
    struct {
        float last, next, phase, ratio, acc;
    } tap[2];
    uint32_t rng;
    float time, time_t, eamt, eamt_t, fb, fract, dlp;
    uint32_t es_hold, room_quiet;
    float comp_env;                                    /* blocks the delay stays awake after the last thing sent to it */
    /* room */
    float *line[NL], *ap[2];
    uint32_t li[NL], ai[2];
    float lp[NL], g[NL], damp, wet, wet_t, mph;
    uint8_t frozen;
} f;

static float rnd(void)                                   /* 0..1 */
{
    f.rng = f.rng * 1664525u + 1013904223u;
    return (float)(f.rng >> 8) * (1.0f / 16777216.0f);
}

void fx_init(float *room, int16_t *echo, float *cho)
{
    uint32_t i, k;
    f.cho = cho;
    for (i = 0; i < FX_CHO; i++)
        cho[i] = 0.0f;
    f.dl = echo;
    for (i = 0; i < FX_ECHO; i++)
        echo[i] = 0;
    for (i = 0; i < FX_ROOM; i++)
        room[i] = 0.0f;
    for (k = 0; k < NL; k++) {
        f.line[k] = room;
        room += LEN[k];
        f.li[k] = 0u;
        f.lp[k] = 0.0f;
        f.g[k] = 0.0f;
    }
    for (k = 0; k < 2u; k++) {
        f.ap[k] = room;
        room += APLEN[k];
        f.ai[k] = 0u;
        f.tap[k].last = f.tap[k].next = 0.5f;
        f.tap[k].phase = k ? 0.37f : 0.0f;
        f.tap[k].ratio = 1.0f;
        f.tap[k].acc = 0.0f;
    }
    f.cw = f.dw = 0u;
    f.cph[0] = 0.0f;
    f.cph[1] = 0.25f;
    f.camt = f.camt_t = f.eamt = f.eamt_t = f.wet = f.wet_t = f.fb = f.fract = f.dlp = f.mph = 0.0f;
    f.time = f.time_t = 0.3f * FS;
    f.damp = 0.4f;
    f.rng = 12345u;
    f.frozen = 0;
    f.es_hold = 0u;
    f.room_quiet = 0u;
    f.comp_env = 0.0f;
}

void fx_set(const fx_set_t *s)
{
    uint32_t k;
    float t60 = 0.4f * fm_exp2f((float)s->size * (5.5f / 99.0f));          /* 0.4 .. 18 s */
    f.camt_t = (float)s->chorus * (1.0f / 99.0f);
    f.eamt_t = (float)s->echo * (1.0f / 99.0f);
    f.time_t = FS * 0.03f * fm_exp2f((float)s->time * (4.6f / 99.0f));     /* 30 .. 730 ms */
    f.fract = (float)s->fract * (1.0f / 99.0f);
    f.fb = (float)s->regen * (0.92f / 99.0f);
    f.wet_t = (float)s->space * (1.0f / 99.0f);
    for (k = 0; k < NL; k++)                                               /* -60 dB after t60 */
        f.g[k] = fm_exp2f(-9.966f * (float)LEN[k] / (FS * t60));
    f.damp = 0.55f - 0.3f * (float)s->size * (1.0f / 99.0f);               /* a larger room is darker */
}

void fx_freeze(int on) { f.frozen = on ? 1 : 0; }

static inline float lfo(float *ph, float inc)            /* -1..1, a sine's shape near enough */
{
    float t;
    *ph += inc;
    if (*ph >= 1.0f)
        *ph -= 1.0f;
    t = 4.0f * *ph - 2.0f;                                /* -2..2 */
    t = t < -1.0f ? -2.0f - t : t > 1.0f ? 2.0f - t : t;  /* a triangle */
    return t * (2.0f - fm_fabsf(t));
}

static inline float echo_read(float d, uint32_t dw)
{
    uint32_t di = (uint32_t)(int32_t)d, r = (dw - di) & (FX_ECHO - 1u);
    float a = (float)f.dl[r], b = (float)f.dl[(r - 1u) & (FX_ECHO - 1u)];
    return (a + (d - (float)di) * (b - a)) * (1.0f / 8192.0f);
}

/* the intervals a fractured repeat may be thrown at, in semitones: fifths and octaves, so it stays with the note */
static const float RATIO[6] = {1.0f, 1.0f, 2.0f, 0.5f, 1.4983f, 0.6674f};

static inline float tap_delay(uint32_t k, float inc, int pitched)
{
    float alpha, d, lo = f.time * (1.0f - 0.8f * f.fract), eff;
    f.tap[k].phase += inc;
    if (f.tap[k].phase >= 1.0f) {                         /* the next time to wander to, and the next pitch */
        f.tap[k].phase -= 1.0f;
        f.tap[k].last = f.tap[k].next;
        f.tap[k].next = rnd();
        if (pitched) {
            f.tap[k].ratio = RATIO[(uint32_t)(rnd() * 5.999f)];
            f.tap[k].acc = 0.0f;
        } else {
            f.tap[k].ratio = 1.0f;
        }
    }
    alpha = 0.5f - 0.5f * fm_sin_pi(FM_PI * (0.5f - f.tap[k].phase));
    d = lo + (f.time - lo) * (f.tap[k].last + (f.tap[k].next - f.tap[k].last) * alpha);
    if (k && f.fract < 0.02f)                             /* unfractured: the right repeat at two thirds of the left's time */
        d *= 2.0f / 3.0f;
    f.tap[k].acc += f.tap[k].ratio - 1.0f;
    eff = d - f.tap[k].acc;
    if (eff < 2.0f || eff > (float)(FX_ECHO - 3u)) {      /* the pitch ran the tap off the tape: a new grain */
        f.tap[k].acc = 0.0f;
        f.tap[k].ratio = 1.0f;
        eff = fm_clampf(d, 2.0f, (float)(FX_ECHO - 3u));
    }
    return eff;
}

void fx_render(const float *in, const float *dry, const float *dryr, const float *send, const float *esend, float *l, float *r, uint32_t n)
{
    uint32_t i, k;
    float es_pk = 0.0f, in_pk = 0.0f, room_pk = 0.0f;
    const float wmax = 4.0f * fm_maxf(f.wet, f.wet_t);        /* (4: the delay's repeats go in too, and may be louder) */
    int room, cho, plain;
    const float winc = 1.0f / FS * (0.2f + 3.0f * f.fract * f.fract);      /* how often the taps wander */
    const int pitched = f.fract > 0.5f;
    const float fb = f.fb, damp = f.frozen ? 1.0f : f.damp;
    /* what every sample moves, in registers for the block (in f, each was read from memory and written back a sample:
     * a store into f's own delay lines might have changed it, for all the compiler knows) */
    float camt = f.camt, eamt = f.eamt, tm = f.time, wet = f.wet, dlp = f.dlp;
    const float camt_t = f.camt_t, eamt_t = f.eamt_t, time_t = f.time_t, wet_t = f.wet_t;
    uint32_t cw = f.cw, dw = f.dw;
    uint32_t es_hold;
    const int frozen = f.frozen;
    if (esend)
        for (i = 0; i < n; i++)
            es_pk = fm_maxf(es_pk, esend[i] < 0.0f ? -esend[i] : esend[i]);
    if (es_pk > 1e-5f)
        f.es_hold = 2400u;                                /* (some 14 s of 256-sample blocks: the repeats out) */
    else if (f.es_hold)
        f.es_hold--;
    es_hold = f.es_hold;
    /* what is silent is not computed: the room when nothing goes in and nothing is left in it, the chorus at none,
     * and the delay unfractured reads its two taps where they stand (no wandering to work out) */
    for (i = 0; i < n; i++) {
        float v = (in[i] < 0.0f ? -in[i] : in[i]) * wmax, w = send[i] < 0.0f ? -send[i] : send[i];
        in_pk = fm_maxf(in_pk, fm_maxf(v, w));
    }
    room = f.frozen || in_pk > 1e-6f || f.room_quiet < 3u;
    cho = f.camt > 1e-4f || f.camt_t > 0.0f;
    plain = f.fract < 0.02f;
    for (i = 0; i < n; i++) {
        float x = in[i], a, b, m, s, y[NL];
        /* chorus: two taps that drift against each other */
        camt += 0.001f * (camt_t - camt);
        f.cho[cw & (FX_CHO - 1u)] = x;
        if (!cho) {
            a = b = x;
        } else {
            float d0 = 530.0f + 170.0f * lfo(&f.cph[0], 0.33f / FS), d1 = 530.0f + 170.0f * lfo(&f.cph[1], 0.41f / FS);
            uint32_t i0 = (uint32_t)(int32_t)d0, i1 = (uint32_t)(int32_t)d1;
            float p0 = f.cho[(cw - i0) & (FX_CHO - 1u)], p1 = f.cho[(cw - i1) & (FX_CHO - 1u)];
            p0 += (d0 - (float)i0) * (f.cho[(cw - i0 - 1u) & (FX_CHO - 1u)] - p0);
            p1 += (d1 - (float)i1) * (f.cho[(cw - i1 - 1u) & (FX_CHO - 1u)] - p1);
            a = x + camt * (0.6f * p0 - 0.4f * x);
            b = x + camt * (0.6f * p1 - 0.4f * x);
        }
        cw++;
        /* fracture */
        eamt += 0.001f * (eamt_t - eamt);
        tm += 0.0004f * (time_t - tm);
        if (eamt > 0.0005f || eamt_t > 0.0f || es_hold) {
            float ea, eb, w;
            if (plain) {
                ea = echo_read(fm_maxf(2.0f, tm), dw);
                eb = echo_read(fm_maxf(2.0f, tm * (2.0f / 3.0f)), dw);
            } else {
                f.time = tm;                              /* (tap_delay reads it there) */
                ea = echo_read(tap_delay(0, winc, pitched), dw);
                eb = echo_read(tap_delay(1, winc * 0.83f, pitched), dw);
            }
            dlp += 0.5f * (0.5f * (ea + eb) - dlp);   /* each repeat a little darker */
            w = fm_clampf((0.5f * (a + b) * eamt + (esend ? esend[i] : 0.0f) + fb * dlp) * 8192.0f, -32767.0f, 32767.0f);
            f.dl[dw & (FX_ECHO - 1u)] = (int16_t)w;
            dw++;
            a += ea;
            b += eb;
        }
        /* the room */
        wet += 0.001f * (wet_t - wet);
        m = frozen ? 0.0f : 0.5f * (a + b) * wet + send[i];
        a += dry[i];
        b += dryr[i];
        if (!room) {
            l[i] = a;
            r[i] = b;
            continue;
        }
        for (k = 0; k < 2u; k++) {                        /* two allpasses smear what goes in */
            float *p = f.ap[k], d = p[f.ai[k]], v = m + 0.6f * d;
            p[f.ai[k]] = v + 1e-18f;
            m = d - 0.6f * v;
            if (++f.ai[k] >= APLEN[k])
                f.ai[k] = 0u;
        }
        s = 0.0f;
        for (k = 0; k < NL; k++) {
            float v = f.line[k][f.li[k]];
            f.lp[k] += damp * (v - f.lp[k]);
            y[k] = f.lp[k];
            s += y[k];
        }
        s *= 2.0f / (float)NL;
        for (k = 0; k < NL; k++) {                        /* each line takes the others' sum less its own (lossless) */
            f.line[k][f.li[k]] = (y[k] - s) * (frozen ? 1.0f : f.g[k]) + m * 0.35f + 1e-18f;
            if (++f.li[k] >= LEN[k])
                f.li[k] = 0u;
        }
        {
            float wl = 0.6f * (y[0] - y[2] + y[4] - y[6]), wr = 0.6f * (y[1] - y[3] + y[5] - y[7]);
            room_pk = fm_maxf(room_pk, fm_maxf(wl < 0.0f ? -wl : wl, wr < 0.0f ? -wr : wr));
            l[i] = a + wl;
            r[i] = b + wr;
        }
    }
    f.camt = camt;
    f.eamt = eamt;
    f.time = tm;
    f.wet = wet;
    f.dlp = dlp;
    f.cw = cw;
    f.dw = dw;
    if (room)
        f.room_quiet = room_pk < 1e-6f && in_pk <= 1e-6f ? f.room_quiet + 1u : 0u;
    for (k = 0; k < NL; k++)
        f.lp[k] = fm_flush(f.lp[k]);
    f.dlp = fm_flush(f.dlp);
}

float fx_level(void) { return f.comp_env; }             /* how loud it is now, about 0..1 (the output's follower) */

/* The tape: the output read from a short delay whose length wanders, so the pitch does: a slow wow, a faster flutter
 * and a drift that never repeats; the top rolled off and a little hiss. All of it goes with the one amount. */
#define TP_M 255u
static struct {
    float l[TP_M + 1u], r[TP_M + 1u];
    float amt, amt_to, d, wow, flut, drift, drift_to, lpl, lpr;
    uint32_t w, rng;
} tp;

void fx_tape(uint32_t amount) { tp.amt_to = (float)(amount > 99u ? 99u : amount) * (1.0f / 99.0f); }

static void tape_run(float *l, float *r, uint32_t n)
{
    uint32_t i, w = tp.w;
    float d = tp.d, d1, dd, a, k, hiss, lpl = tp.lpl, lpr = tp.lpr;
    const float dt = (float)n * (1.0f / 44117.6f);
    if (tp.amt_to == 0.0f && tp.amt < 0.001f && tp.d < 0.01f) {   /* off: the lines kept filled, for when it comes on */
        for (i = 0; i < n; i++, w++) {
            tp.l[w & TP_M] = l[i];
            tp.r[w & TP_M] = r[i];
        }
        tp.w = w;
        tp.amt = 0.0f;
        tp.d = 0.0f;
        return;
    }
    tp.amt += 0.02f * (tp.amt_to - tp.amt);
    a = tp.amt;
    tp.wow += dt * 0.63f;                                 /* turns a second */
    tp.flut += dt * 6.7f;
    if (tp.wow >= 1.0f) {
        tp.wow -= 1.0f;
        tp.rng = tp.rng * 1664525u + 1013904223u;         /* a new place for the drift to head for, each turn of the wow */
        tp.drift_to = (float)(tp.rng >> 8) * (1.0f / 16777216.0f);
    }
    if (tp.flut >= 1.0f)
        tp.flut -= 1.0f;
    tp.drift += dt * 0.9f * (tp.drift_to - tp.drift);
    /* the delay in samples. Its slope is the pitch: at full, the wow +-14 cents, the flutter +-2, the drift a few more */
    d1 = a * (125.0f + 88.0f * fm_sin_turns(tp.wow) + 1.4f * fm_sin_turns(tp.flut) + 60.0f * (tp.drift - 0.5f));
    dd = (d1 - d) / (float)n;
    k = 1.0f - 0.72f * a;                                 /* the top: open, down to about 2.5 kHz */
    hiss = a * a * 0.0016f;
    for (i = 0; i < n; i++, w++) {
        uint32_t di, rng;
        float fr, x, y;
        tp.l[w & TP_M] = l[i];
        tp.r[w & TP_M] = r[i];
        d += dd;
        di = (uint32_t)d;
        fr = d - (float)di;
        x = tp.l[(w - di) & TP_M];
        x += fr * (tp.l[(w - di - 1u) & TP_M] - x);
        y = tp.r[(w - di) & TP_M];
        y += fr * (tp.r[(w - di - 1u) & TP_M] - y);
        rng = tp.rng = tp.rng * 1664525u + 1013904223u;
        x += hiss * ((float)(rng >> 16) * (1.0f / 32768.0f) - 1.0f);
        y += hiss * ((float)(rng & 0xFFFFu) * (1.0f / 32768.0f) - 1.0f);
        lpl += k * (x - lpl);
        lpr += k * (y - lpr);
        l[i] = lpl;
        r[i] = lpr;
    }
    tp.w = w;
    tp.d = d;
    tp.lpl = lpl;
    tp.lpr = lpr;
}

#define OUT_DRIVE 1.7f
#define OUT_THRESH 0.35f
void fx_out(float *l, float *r, const float *cl, const float *cr, int32_t *lr, uint32_t n, float gain)
{
    uint32_t i;
    float env = f.comp_env;
    tape_run(l, r, n);
    if (cl)
        for (i = 0; i < n; i++) {
            l[i] += cl[i];
            r[i] += cr[i];
        }
    for (i = 0; i < n; i++) {
        float a = l[i] * OUT_DRIVE, b = r[i] * OUT_DRIVE, pa = a < 0.0f ? -a : a, pb = b < 0.0f ? -b : b, pk = pa > pb ? pa : pb;
        env += (pk > env ? 0.5f : 0.00011f) * (pk - env);
        if (env > OUT_THRESH) {
            float g = fm_sqrtf(OUT_THRESH / env);
            a *= g;
            b *= g;
            pk *= g;
        }
        if (pk < 0.06f) {                                 /* (tanh x = x - x^3 / 3 down here, to a part in a million) */
            a -= a * a * a * (1.0f / 3.0f);
            b -= b * b * b * (1.0f / 3.0f);
        } else {
            a = fm_tanhf(a);
            b = fm_tanhf(b);
        }
        lr[2u * i] = (int32_t)(a * gain);
        lr[2u * i + 1u] = (int32_t)(b * gain);
    }
    f.comp_env = env < 1e-20f ? 0.0f : env;
}
