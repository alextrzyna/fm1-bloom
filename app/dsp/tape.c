/* SPDX-License-Identifier: MPL-2.0 */
#include "tape.h"
#include "fastmath.h"
#include "../reelmap.h"

typedef struct {
    const char *name;
    uint32_t at, len;              /* in the reels' samples */
    uint8_t nslice, first;         /* its slices: TAPE_SLICE[first ..], starts within the reel; the last ends at len */
} reel_t;
#include "../reels.inc"            /* TAPE_PACK and its blocks' places, TAPE_SLICE, REELS (tools/reels.py) */
#define NREEL (sizeof REELS / sizeof REELS[0])
typedef char tape_six_films[NREEL == TAPE_FILMS ? 1 : -1];

/* The bank's reels (docs/REELS-FORMAT.md): its slots as tape_bank_set found them, read in place through bank_at.
 * A slot's samples are its own, at its own rate (the films' divided by 1, 2 or 3), in blocks a table points to. */
#define BANK_FIRST REEL_HEAD       /* 720: the first byte after the header, its 16 bytes and 8 slots of 88 */
typedef char tape_head_720[16u + TAPE_SLOTS * 88u == BANK_FIRST && BANK_FIRST == 720u ? 1 : -1];
typedef struct {
    char name[11];
    uint8_t rate, nslice;          /* rate 0: an empty slot */
    uint32_t len, table;           /* samples; where its block table is */
    uint32_t start[16];            /* its slices, in its own samples */
} slot_t;
static slot_t slot[TAPE_SLOTS];
static tape_at_fn bank_at;         /* 0: no bank */
static uint32_t bank_len;

#define NTV 4u
typedef struct {
    uint32_t at;                   /* the slice's start, in the reels' samples */
    uint32_t pos, end;             /* 20.12, from the slice's start; end in samples */
    uint32_t step;                 /* pos's step a sample, in 256ths (a slower reel's is not a whole number of 4096ths) */
    uint8_t carry;                 /* the 256ths the blocks so far have not taken */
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
    uint8_t reel;                  /* the voice's reel: a film (the blocks of all six in one row) or a slot */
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

static inline uint32_t le32(const uint8_t *p) { return p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24; }

/* A block's samples are steps: mu-law's 256 in order of loudness, 0 the loudest negative, shifted down by the block's
 * shift (0 for the films; up to 4, 4 bits, for a coarse reel of the person's). Each is guessed from the two before,
 * as plain numbers, and coded as what the guess missed by. */
static inline int32_t tape_guess(uint32_t pr, int32_t x1, int32_t x2)
{
    return pr == 0u ? x1 : pr == 1u ? 2 * x1 - x2 : pr == 2u ? (15 * x1 - 7 * x2) >> 3 : 0;
}
static inline int32_t tape_step(int32_t g)                /* the step a plain number falls on */
{
    uint32_t a = (uint32_t)(g < 0 ? -g : g), e, m;
    a = (a > 32124u ? 32124u : a) + 0x84u;
    e = 24u - (uint32_t)__builtin_clz(a);
    m = (e << 4) | ((a >> (e + 3u)) & 15u);
    return g >= 0 ? 128 + (int32_t)m : 127 - (int32_t)m;
}
static inline int32_t tape_lin(int32_t o)                 /* a step's plain number */
{
    const uint32_t m = (uint32_t)(o >= 128 ? o - 128 : 127 - o) & 127u;
    const int32_t lin = (int32_t)((((m & 15u) << 3) + 0x84u) << (m >> 4)) - 0x84;
    return o >= 128 ? lin : -lin;
}
static inline int32_t tape_stood(int32_t v, uint32_t s)   /* the step a coarse one stands for: the middle of its cell */
{
    v = (v << s) + ((1 << s) >> 1);
    return v > 255 ? 255 : v;
}

/* the bytes of a reel's block (and the four after it, which tape_bits reads ahead), or 0 */
static const uint8_t *tape_block(uint32_t reel, uint32_t blk)
{
    const slot_t *sl;
    const uint8_t *t;
    uint32_t at, fl, left;
    if (reel < TAPE_FILMS)
        return blk < sizeof TAPE_OFF / sizeof TAPE_OFF[0] ? TAPE_PACK + TAPE_BASE[blk >> 4] + TAPE_OFF[blk] : 0;
    sl = &slot[(reel - TAPE_FILMS) % TAPE_SLOTS];
    if (!bank_at || !sl->rate || blk >= (sl->len >> 8) + ((sl->len & 255u) != 0u) || !(t = bank_at(sl->table + 4u * blk, 4u)))
        return 0;
    at = le32(t);
    if (at >= bank_len || reel_flash(at, &fl, &left))
        return 0;
    return bank_at(at, left < bank_len - at ? left : bank_len - at);   /* to its run's end: the block lies inside */
}

/* a block's samples: written once, made twice (the films' shift 0, a coarse reel's), the films' way as fast as before */
static inline __attribute__((always_inline)) void tape_decode(const uint8_t *p, uint8_t *out, uint32_t pr, uint32_t k, uint32_t s)
{
    const int32_t hi = 255 >> s, half = (1 << s) >> 1;
    uint32_t bp = 0, i;
    int32_t x1 = 0, x2 = 0;                               /* the two samples before, as plain numbers */
    for (i = 0; i < TB; i++) {
        uint32_t w = tape_bits(p, bp), n = ~w ? (uint32_t)__builtin_clz(~w) : 32u, z, m;
        int32_t o, lin;
        if (n < 24u) {                                    /* n ones and a zero, then k bits */
            z = (n << k) | (k ? (w << (n + 1u)) >> (32u - k) : 0u);
            bp += n + 1u + k;
        } else {                                          /* 24 ones: the code whole, in 9 bits */
            z = tape_bits(p, bp + 24u) >> 23;
            bp += 33u;
        }
        o = (tape_step(tape_guess(pr, x1, x2)) >> s) + ((z & 1u) ? -(int32_t)((z + 1u) >> 1) : (int32_t)(z >> 1));
        o = o < 0 ? 0 : o > hi ? hi : o;                  /* (in a block that passed the check it always is) */
        if (s) {
            o = (o << s) + half;
            o = o > 255 ? 255 : o;
        }
        m = (uint32_t)(o >= 128 ? o - 128 : 127 - o) & 127u;
        lin = (int32_t)((((m & 15u) << 3) + 0x84u) << (m >> 4)) - 0x84;
        out[i] = (uint8_t)~(o >= 128 ? m : 0x80u | m);
        x2 = x1;
        x1 = o >= 128 ? lin : -lin;
    }
}

/* (kept out of tape_render: once a block of 256 samples, and inlined there it slowed the loop it sat in by a fifth) */
__attribute__((noinline)) static void tape_unpack(uint32_t reel, uint32_t blk, uint8_t *out)
{
    const uint8_t *p = tape_block(reel, blk);
    uint32_t i, s;
    if (!p) {
        for (i = 0; i < TB; i++)
            out[i] = 0xFFu;
        return;
    }
    s = (uint32_t)p[0] >> 5;                              /* the first byte: shift, predictor, k */
    if (s)
        tape_decode(p + 1, out, ((uint32_t)p[0] >> 3) & 3u, p[0] & 7u, s);
    else
        tape_decode(p + 1, out, ((uint32_t)p[0] >> 3) & 3u, p[0] & 7u, 0u);
}

/* The check's reading of a block, slow and careful: a bit at a time, never past the n bytes there are. The bytes the
 * block's codes take, or -1: its shift over 4, a step outside 0..(255 >> shift), or the codes running past n. */
#ifndef TAPE_CHECKED
#define TAPE_CHECKED()             /* (a test counts the blocks the check decodes) */
#endif
static int32_t tape_block_size(const uint8_t *p, uint32_t n)
{
    const uint32_t s = (uint32_t)p[0] >> 5, pr = ((uint32_t)p[0] >> 3) & 3u, k = p[0] & 7u, nb = 8u * n;
    uint32_t bp = 8, i, j;
    int32_t x1 = 0, x2 = 0;
    TAPE_CHECKED();
    if (s > 4u)
        return -1;
    for (i = 0; i < TB; i++) {
        uint32_t q = 0, c, v = 0, z;
        int32_t o;
        while (q < 24u) {
            if (bp >= nb)
                return -1;
            if (!((p[bp >> 3] >> (7u - (bp & 7u))) & 1u)) {
                bp++;
                break;
            }
            bp++;
            q++;
        }
        c = q == 24u ? 9u : k;
        if (bp + c > nb)
            return -1;
        for (j = 0; j < c; j++, bp++)
            v = (v << 1) | ((p[bp >> 3] >> (7u - (bp & 7u))) & 1u);
        z = q == 24u ? v : (q << k) | v;
        o = (tape_step(tape_guess(pr, x1, x2)) >> s) + ((z & 1u) ? -(int32_t)((z + 1u) >> 1) : (int32_t)(z >> 1));
        if (o < 0 || o > (255 >> s))
            return -1;
        x2 = x1;
        x1 = tape_lin(tape_stood(o, s));
    }
    return (int32_t)((bp + 7u) >> 3);
}

static inline uint8_t tape_at(tblock_t *c, uint32_t j)    /* sample j of the reels */
{
    const uint32_t b = j >> 8;
    uint32_t w = c->blk[0] == b ? 0u : c->blk[1] == b ? 1u : 2u;
    if (w == 2u) {
        w = c->last ^ 1u;
        tape_unpack(c->reel, b, c->s[w]);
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

static uint32_t crc_add(uint32_t c, const uint8_t *p, uint32_t n)   /* zlib's CRC-32, carried on from c */
{
    static const uint32_t T[16] = {0x00000000u, 0x1DB71064u, 0x3B6E20C8u, 0x26D930ACu, 0x76DC4190u, 0x6B6B51F4u,
                                   0x4DB26158u, 0x5005713Cu, 0xEDB88320u, 0xF00F9344u, 0xD6D6A3E8u, 0xCB61B38Cu,
                                   0x9B64C2B0u, 0x86D3D2D4u, 0xA00AE278u, 0xBDBDF21Cu};
    c = ~c;
    while (n--) {
        c ^= *p++;
        c = (c >> 4) ^ T[c & 15u];
        c = (c >> 4) ^ T[c & 15u];
    }
    return ~c;
}

/* A slot of the header (its rate not 0) by the format's rules, into o, all but its blocks: 1 if it holds. Its table's
 * bytes are added to *spent, and no more than the bank's own bytes after the header may be spent (see tape_bank_set) */
static int tape_slot_take(tape_at_fn at, const uint8_t *h, uint32_t length, uint32_t *spent, slot_t *o)
{
    const uint32_t rate = h[10], ns = h[11], n = le32(h + 12), table = le32(h + 16), nb = (n >> 8) + ((n & 255u) != 0u);
    uint32_t i, fl, left;
    if (rate > 3u || ns < 1u || ns > 16u || n < 1u)
        return 0;
    for (i = 0; i < 10u; i++)
        if (!((h[i] >= 'A' && h[i] <= 'Z') || (h[i] >= '0' && h[i] <= '9') || h[i] == ' '))
            return 0;
    for (i = 0; i < ns; i++) {
        o->start[i] = le32(h + 20u + 4u * i);
        if (i ? o->start[i] <= o->start[i - 1u] : o->start[i] != 0u)
            return 0;
    }
    if (o->start[ns - 1u] >= n)
        return 0;
    /* the table: inside [720, length), in one run */
    if (table < BANK_FIRST || table >= length || (uint64_t)table + 4u * (uint64_t)nb > length || reel_flash(table, &fl, &left)
        || left < 4u * nb || !at(table, 4u * nb))
        return 0;
    if ((*spent += 4u * nb) > length - BANK_FIRST)
        return 0;
    for (i = 0; i < 10u; i++)
        o->name[i] = (char)h[i];
    for (i = 10; i > 0u && o->name[i - 1u] == ' '; i--)
        ;
    o->name[i] = 0;
    o->nslice = (uint8_t)ns;
    o->len = n;
    o->table = table;
    o->rate = (uint8_t)rate;
    return 1;
}

/* a taken slot's blocks, each decoded once: inside the length and its run with its four bytes, its codes sound. Each
 * one's bytes and its four are added to *spent: 1 if all hold and the bank's bytes are not overspent */
static int tape_slot_blocks(tape_at_fn at, const slot_t *o, uint32_t length, uint32_t *spent)
{
    const uint32_t nb = (o->len >> 8) + ((o->len & 255u) != 0u);
    const uint8_t *t = at(o->table, 4u * nb);
    uint32_t i, fl, left;
    if (!t)
        return 0;
    for (i = 0; i < nb; i++) {
        const uint32_t b = le32(t + 4u * i);
        const uint8_t *p;
        uint32_t room;
        int32_t used;
        if (b < BANK_FIRST || b >= length || reel_flash(b, &fl, &left))
            return 0;
        room = left < length - b ? left : length - b;
        if (!(p = at(b, room)) || (used = tape_block_size(p, room)) < 0 || (uint32_t)used + 4u > room)
            return 0;
        if ((*spent += (uint32_t)used + 4u) > length - BANK_FIRST)
            return 0;
    }
    return 1;
}

/* What the check costs is bounded by the bank's size: tables and blocks may not overlap or repeat, so their bytes (a
 * table's, a block's and its four) add up to no more than the bank's after its header. A bank that shares one block
 * among a table's entries, or one table among slots, would otherwise be decoded over and over (a 45 KB bank could ask
 * for 86,544 blocks, which on the device could outlast the 8 s watchdog, and at every start). The cheap checks come first: the
 * header, the CRC, every slot and its table and the tables' bytes, before any block is decoded. */
int tape_bank_set(tape_at_fn at, uint32_t room)
{
    const uint8_t *h, *p;
    uint32_t i, x, n, length, crc = 0, fl, left, spent = 0;
    int reels = 0, good = 1;
    for (i = 0; i < NTV; i++)
        tv[i].on = 0;
    bank_at = 0;
    bank_len = 0;
    for (i = 0; i < TAPE_SLOTS; i++)
        slot[i].rate = 0;
    if (!at || !(h = at(0, BANK_FIRST)))
        return 0;
    if (h[0] != 'B' || h[1] != 'L' || h[2] != 'R' || h[3] != 'B' || h[4] != 1u || h[5] != TAPE_SLOTS)
        return 0;
    length = le32(h + 8);
    if (length < BANK_FIRST || length > room)
        return 0;
    for (x = 16; x < length; x += n) {                    /* the CRC, a run at a time */
        if (reel_flash(x, &fl, &left))
            return 0;
        n = left < length - x ? left : length - x;
        if (!(p = at(x, n)))
            return 0;
        crc = crc_add(crc, p, n);
    }
    if (crc != le32(h + 12))
        return 0;
    for (i = 0; i < TAPE_SLOTS && good; i++)              /* an empty slot is read no further than its rate */
        if (h[16u + 88u * i + 10u])
            good = tape_slot_take(at, h + 16u + 88u * i, length, &spent, &slot[i]);
    for (i = 0; i < TAPE_SLOTS && good; i++)
        if (slot[i].rate) {
            good = tape_slot_blocks(at, &slot[i], length, &spent);
            reels++;
        }
    if (!good) {
        for (i = 0; i < TAPE_SLOTS; i++)
            slot[i].rate = 0;
        return 0;
    }
    bank_at = at;
    bank_len = length;
    return reels;
}

uint32_t tape_reels(void) { return TAPE_FILMS + TAPE_SLOTS; }

static const slot_t *tape_slot(uint32_t r)                /* reel r's slot if it is one and holds a reel, else 0 */
{
    r %= TAPE_FILMS + TAPE_SLOTS;
    return r >= TAPE_FILMS && bank_at && slot[r - TAPE_FILMS].rate ? &slot[r - TAPE_FILMS] : 0;
}

const char *tape_reel_name(uint32_t r)
{
    r %= TAPE_FILMS + TAPE_SLOTS;
    return r < TAPE_FILMS ? REELS[r].name : tape_slot(r) ? tape_slot(r)->name : "EMPTY";
}

uint32_t tape_slices(uint32_t r)
{
    r %= TAPE_FILMS + TAPE_SLOTS;
    return r < TAPE_FILMS ? REELS[r].nslice : tape_slot(r) ? tape_slot(r)->nslice : 0u;
}

void tape_set(uint32_t deck, uint32_t what, uint32_t v)
{
    if (deck < TAPE_DECKS && what < TP_N)
        set[deck][what] = (uint8_t)(v > 127u ? 127u : v);
}

uint32_t tape_get(uint32_t deck, uint32_t what) { return deck < TAPE_DECKS && what < TP_N ? set[deck][what] : 0u; }

void tape_note_on(uint32_t deck, uint32_t note, uint32_t vel)
{
    const uint8_t *s;
    const reel_t *r = 0;
    const slot_t *bs = 0;
    uint32_t i, best = 0, sl, a, b, reel, ns, len;
    float semis, lv, pan;
    tv_t *v;
    if (deck >= TAPE_DECKS)
        return;
    s = set[deck];
    reel = s[TP_REEL] % (TAPE_FILMS + TAPE_SLOTS);
    if (reel < TAPE_FILMS) {
        r = &REELS[reel];
        ns = r->nslice;
        len = r->len;
    } else if ((bs = tape_slot(reel)) != 0) {
        ns = bs->nslice;
        len = bs->len;
    } else {
        return;                                           /* an empty slot: nothing */
    }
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
        k %= (int32_t)ns;
        sl = (uint32_t)(k < 0 ? k + (int32_t)ns : k);
    } else {
        sl = s[TP_SLICE] % ns;
        semis += (float)note - 60.0f;
    }
    a = r ? TAPE_SLICE[r->first + sl] : bs->start[sl];
    /* to the slice's end (ONESHOT: the word, whatever the key does), or on through the reel while the key is held */
    b = s[TP_ONESHOT] >= 64u && sl + 1u < ns ? (r ? TAPE_SLICE[r->first + sl + 1u] : bs->start[sl + 1u]) : len;
    v->at = r ? r->at + a : a;                            /* (the films' blocks run on from one film to the next) */
    tb[best].reel = (uint8_t)reel;
    tb[best].blk[0] = tb[best].blk[1] = TB_NONE;
    tb[best].last = 0;
    v->end = b - a - 1u;
    if (v->end > 0xFFFFEu)
        v->end = 0xFFFFEu;
    /* a slower reel: a half or a third as many of its samples a second, exactly (each render takes a whole number of
     * 4096ths a sample and carries the 256ths left over to the next) */
    v->step = ((uint32_t)(4096.0f / 3.0f * fm_exp2f(semis * (1.0f / 12.0f))) << 8) / (bs ? bs->rate : 1u);
    v->carry = 0;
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
        const uint32_t f = v->step + v->carry, inc = f >> 8, end = v->end;
        float lp = v->lp, env = v->env;
        const float kk = v->k, gl = v->gl, gr = v->gr, gc = v->gc, ge = v->ge;
        float *const ol = v->clean ? bus->x : bus->b, *const orr = v->clean ? bus->y : bus->d;
        if (!v->on)
            continue;
        v->carry = (uint8_t)(f & 255u);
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
