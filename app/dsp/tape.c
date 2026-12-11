/* SPDX-License-Identifier: MPL-2.0 */
#include "tape.h"
#include "fastmath.h"

typedef struct {
    const char *name;
    uint32_t at, len;              /* in the reels' samples */
    uint8_t nslice, first;         /* its slices: TAPE_SLICE[first ..], starts within the reel; the last ends at len */
} reel_t;
#include "../reels.inc"            /* TAPE_PACK and its blocks' places, TAPE_SLICE, REELS (tools/reels.py) */
#define NREEL (sizeof REELS / sizeof REELS[0])

#define NTV 4u
typedef struct {
    uint32_t at;                   /* the slice's start, in the reels' samples */
    uint32_t pos, inc, end;        /* 20.12, from the slice's start; end in samples */
    float lp, env, lv, gl, gr, gc, ge, k;
    uint8_t on, held, rev, oneshot, deck, note, clean;
    uint32_t age;
} tv_t;
static tv_t tv[NTV];

/* The reels are packed (tools/tapepack.py: a quarter smaller, nothing lost). A voice keeps the two blocks it is
 * reading unpacked: the one under its place and, at a block's edge, its neighbour, forwards or backwards. */
#define TB 256u                    /* samples a block */
#define TB_NONE 0xFFFFFFFFu
typedef struct {
    uint32_t blk[2];
    uint8_t last;                  /* the one read last: the other is given up for a new block */
    uint8_t s[2][TB];              /* mu-law, as before the packing */
} tblock_t;
static tblock_t tb[NTV];

static inline uint32_t tape_bits(const uint8_t *p, uint32_t bp)   /* the 32 bits from bit bp on */
{
    const uint8_t *q = p + (bp >> 3);
    const uint32_t sh = bp & 7u, w = ((uint32_t)q[0] << 24) | ((uint32_t)q[1] << 16) | ((uint32_t)q[2] << 8) | q[3];
    return sh ? (w << sh) | ((uint32_t)q[4] >> (8u - sh)) : w;
}

static void tape_unpack(uint32_t blk, uint8_t *out)
{
    const uint8_t *p;
    uint32_t bp = 0, i, k, pr;
    int32_t x1 = 0, x2 = 0;                               /* the two samples before, as plain numbers */
    if (blk >= sizeof TAPE_OFF / sizeof TAPE_OFF[0]) {
        for (i = 0; i < TB; i++)
            out[i] = 0xFFu;
        return;
    }
    p = TAPE_PACK + TAPE_BASE[blk >> 4] + TAPE_OFF[blk];
    pr = (uint32_t)p[0] >> 3;
    k = p[0] & 7u;
    p++;
    for (i = 0; i < TB; i++) {
        uint32_t w = tape_bits(p, bp), n = ~w ? (uint32_t)__builtin_clz(~w) : 32u, z, a, e, m;
        int32_t g, o, lin;
        if (n < 24u) {                                    /* n ones and a zero, then k bits */
            z = (n << k) | (k ? (w << (n + 1u)) >> (32u - k) : 0u);
            bp += n + 1u + k;
        } else {                                          /* 24 ones: the code whole, in 9 bits */
            z = tape_bits(p, bp + 24u) >> 23;
            bp += 33u;
        }
        g = pr == 0u ? x1 : pr == 1u ? 2 * x1 - x2 : pr == 2u ? (15 * x1 - 7 * x2) >> 3 : 0;
        a = (uint32_t)(g < 0 ? -g : g);                   /* the guess's place among mu-law's steps */
        a = (a > 32124u ? 32124u : a) + 0x84u;
        e = 24u - (uint32_t)__builtin_clz(a);
        m = (e << 4) | ((a >> (e + 3u)) & 15u);
        o = (g >= 0 ? 128 + (int32_t)m : 127 - (int32_t)m) + ((z & 1u) ? -(int32_t)((z + 1u) >> 1) : (int32_t)(z >> 1));
        m = (uint32_t)(o >= 128 ? o - 128 : 127 - o) & 127u;
        lin = (int32_t)((((m & 15u) << 3) + 0x84u) << (m >> 4)) - 0x84;
        out[i] = (uint8_t)~(o >= 128 ? m : 0x80u | m);
        x2 = x1;
        x1 = o >= 128 ? lin : -lin;
    }
}

static inline uint8_t tape_at(tblock_t *c, uint32_t j)    /* sample j of the reels */
{
    const uint32_t b = j >> 8;
    uint32_t w = c->blk[0] == b ? 0u : c->blk[1] == b ? 1u : 2u;
    if (w == 2u) {
        w = c->last ^ 1u;
        tape_unpack(b, c->s[w]);
        c->blk[w] = b;
    }
    c->last = (uint8_t)w;
    return c->s[w][j & (TB - 1u)];
}
static uint8_t set[TAPE_DECKS][TP_N];
static float ulaw[256];
static uint32_t ages;

void tape_init(void)
{
    uint32_t i, d;
    for (i = 0; i < 256u; i++) {                          /* G.711 mu-law, to +-1 */
        uint32_t u = ~i & 0xFFu, e = (u >> 4) & 7u, m = u & 15u;
        float v = (float)((((m << 3) + 0x84u) << e) - 0x84u) * (1.0f / 32124.0f);
        ulaw[i] = (u & 0x80u) ? -v : v;
    }
    for (d = 0; d < TAPE_DECKS; d++) {
        for (i = 0; i < TP_N; i++)
            set[d][i] = 0;
        set[d][TP_SPEED] = 64;
        set[d][TP_TONE] = 127;
        set[d][TP_LEVEL] = 100;
        set[d][TP_PAN] = 64;
        set[d][TP_ROOM] = 30;
    }
    for (i = 0; i < NTV; i++)
        tv[i].on = 0;
}

uint32_t tape_reels(void) { return (uint32_t)NREEL; }
const char *tape_reel_name(uint32_t r) { return REELS[r % NREEL].name; }
uint32_t tape_slices(uint32_t r) { return REELS[r % NREEL].nslice; }

void tape_set(uint32_t deck, uint32_t what, uint32_t v)
{
    if (deck < TAPE_DECKS && what < TP_N)
        set[deck][what] = (uint8_t)(v > 127u ? 127u : v);
}

uint32_t tape_get(uint32_t deck, uint32_t what) { return deck < TAPE_DECKS && what < TP_N ? set[deck][what] : 0u; }

void tape_note_on(uint32_t deck, uint32_t note, uint32_t vel)
{
    const uint8_t *s;
    const reel_t *r;
    uint32_t i, best = 0, sl, a, b;
    float semis, lv, pan;
    tv_t *v;
    if (deck >= TAPE_DECKS)
        return;
    s = set[deck];
    r = &REELS[s[TP_REEL] % NREEL];
    for (i = 0; i < NTV; i++) {                           /* a free one, or the oldest */
        if (!tv[i].on) {
            best = i;
            break;
        }
        if (tv[i].age < tv[best].age)
            best = i;
    }
    v = &tv[best];
    semis = (float)s[TP_SPEED] - 64.0f;
    if (deck != 1u) {
        int32_t k = (int32_t)note - (deck == 2u ? 53 : 36);   /* the first slice: note 36, or the panel's first key */
        k %= (int32_t)r->nslice;
        sl = (uint32_t)(k < 0 ? k + (int32_t)r->nslice : k);
    } else {
        sl = s[TP_SLICE] % r->nslice;
        semis += (float)note - 60.0f;
    }
    a = TAPE_SLICE[r->first + sl];
    /* to the slice's end (ONESHOT: the word, whatever the key does), or on through the reel while the key is held */
    b = s[TP_ONESHOT] >= 64u && sl + 1u < r->nslice ? TAPE_SLICE[r->first + sl + 1u] : r->len;
    v->at = r->at + a;
    tb[best].blk[0] = tb[best].blk[1] = TB_NONE;
    tb[best].last = 0;
    v->end = b - a - 1u;
    if (v->end > 0xFFFFEu)
        v->end = 0xFFFFEu;
    v->inc = (uint32_t)(4096.0f / 3.0f * fm_exp2f(semis * (1.0f / 12.0f)));
    v->rev = s[TP_REVERSE] >= 64u;
    v->pos = 0;
    v->oneshot = s[TP_ONESHOT] >= 64u;
    v->clean = s[TP_CLEAN] >= 64u;
    lv = (float)s[TP_LEVEL] * 0.01f * (0.25f + 0.75f * (float)vel * (1.0f / 127.0f));
    pan = (float)s[TP_PAN] * (1.0f / 127.0f);
    v->gl = lv * fm_sqrtf(1.0f - pan) * 1.414f;
    v->gr = lv * fm_sqrtf(pan) * 1.414f;
    v->gc = lv * (float)s[TP_ROOM] * (1.0f / 127.0f);
    v->ge = lv * (float)s[TP_ECHO] * (1.0f / 127.0f);
    {                                                     /* TONE: a low-pass from 500 Hz to open */
        float t = (float)s[TP_TONE] * (1.0f / 127.0f);
        v->k = t >= 0.99f ? 1.0f : fm_minf(1.0f, 0.07f * fm_exp2f(t * 3.8f));
    }
    v->lp = 0.0f;
    v->env = 0.0f;
    v->held = 1;
    v->deck = (uint8_t)deck;
    v->note = (uint8_t)note;
    v->age = ++ages;
    v->on = 1;
}

void tape_note_off(uint32_t deck, uint32_t note)
{
    uint32_t i;
    for (i = 0; i < NTV; i++)
        if (tv[i].on && tv[i].deck == deck && tv[i].note == note && !tv[i].oneshot)
            tv[i].held = 0;
}

void tape_all_off(void)
{
    uint32_t i;
    for (i = 0; i < NTV; i++)
        tv[i].held = tv[i].oneshot = 0;
}

float tape_level(uint32_t deck)
{
    uint32_t i;
    float m = 0.0f;
    for (i = 0; i < NTV; i++)
        if (tv[i].on && tv[i].deck == deck) {
            const float a = (tv[i].lp < 0.0f ? -tv[i].lp : tv[i].lp) * tv[i].env * (tv[i].gl + tv[i].gr);
            if (a > m)
                m = a;
        }
    return m;
}

uint32_t tape_active(void)
{
    uint32_t i, n = 0;
    for (i = 0; i < NTV; i++)
        n += tv[i].on;
    return n;
}

void tape_render(res_bus_t *bus, uint32_t n)
{
    uint32_t i, k;
    for (k = 0; k < NTV; k++) {
        tv_t *v = &tv[k];
        tblock_t *const c = &tb[k];
        const uint32_t at = v->at;
        uint32_t pos = v->pos;
        const uint32_t inc = v->inc, end = v->end;
        float lp = v->lp, env = v->env;
        const float kk = v->k, gl = v->gl, gr = v->gr, gc = v->gc, ge = v->ge;
        float *const ol = v->clean ? bus->x : bus->b, *const orr = v->clean ? bus->y : bus->d;
        if (!v->on)
            continue;
        for (i = 0; i < n; i++) {
            uint32_t ip = pos >> 12, left;
            float fr = (float)(pos & 4095u) * (1.0f / 4096.0f), a, b, x, tgt;
            if (ip >= end) {
                v->on = 0;
                break;
            }
            left = end - ip;
            if (v->rev) {
                a = ulaw[tape_at(c, at + end - ip)];
                b = ulaw[tape_at(c, at + end - ip - 1u)];
            } else {
                a = ulaw[tape_at(c, at + ip)];
                b = ulaw[tape_at(c, at + ip + 1u)];
            }
            x = a + fr * (b - a);
            lp += kk * (x - lp);
            /* in over 3 ms; out over 25 ms when let go, and over the slice's last 40 samples */
            tgt = v->held || v->oneshot ? 1.0f : 0.0f;
            env += (tgt > env ? 0.008f : 0.001f) * (tgt - env);
            x = lp * env * (left < 40u ? (float)left * 0.025f : 1.0f);
            ol[i] += x * gl;
            orr[i] += x * gr;
            bus->c[i] += x * gc;
            bus->e[i] += x * ge;
            pos += inc;
            if (tgt == 0.0f && env < 0.001f) {
                v->on = 0;
                break;
            }
        }
        v->pos = pos;
        v->lp = lp;
        v->env = env;
    }
}
