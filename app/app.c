/* SPDX-License-Identifier: MPL-2.0 */
/* BLOOM: the app around dsp/res.c. 32 patches, played from the keys (velocity, and pressure on the bow) and MIDI.
 *
 *   PRESET    the patch                 ALGORITHM the model (string, gong, bowl)
 *   K1..K4    the page's four values    EDIT      the other page
 *   SAVE      the bank to flash         OCT- OCT+ the keys' octave
 *   PLAY REC SEQ   the sequencer (below): five tracks (the four parts and the kit) of up to 64 steps, four patterns
 *
 * The engine belongs to the audio interrupt: the main loop sends it notes, patches and edits through a ring. */
#include "fastmath.h"
#include "dsp/res.h"
#include "dsp/fx.h"
#include "dsp/tape.h"

#define NPATCH 80u
static uint8_t bank[NPATCH][RES_PATCH];
static uint8_t cur, dirty, page;
static int8_t octave;
static uint8_t held_oct = 2;              /* the patch's octave, taken when no key is down (a held key finds its note off) */
static float pool[RES_TOTAL] PLAT_POOL, room[FX_ROOM] PLAT_POOL, cho[FX_CHO] PLAT_POOL;
static int16_t echo[FX_ECHO] PLAT_POOL;

/* ------------------------------------------------------- main loop -> audio --- */
enum { AEV_ON, AEV_OFF, AEV_PATCH, AEV_BYTE, AEV_ALLOFF, AEV_PRESS, AEV_FREEZE, AEV_PLAY, AEV_LEVEL };
typedef struct {
    uint8_t type, a;
    uint16_t b;
} ev_t;
#define NEV 64u
static ev_t evq[NEV];
static volatile uint32_t ev_w, ev_r;

static void ev_push(uint32_t type, uint32_t a, uint32_t b)
{
    uint32_t w = ev_w;
    if (((w + 1u) % NEV) == ev_r)
        return;
    evq[w].type = (uint8_t)type;
    evq[w].a = (uint8_t)a;
    evq[w].b = (uint16_t)b;
    ev_w = (w + 1u) % NEV;
}

static volatile uint8_t midi_pc, stats_req, vis_note = 62;   /* vis_note: the last note played, for the plate */
static volatile uint32_t voices_now;
static volatile uint8_t vis_pnote[RES_PARTS] = {62, 50, 57, 69, 60};   /* each part's last note: its strip of sand's figure */
static volatile uint8_t frozen;

static fx_set_t fxs;                         /* the effects as they stand: the patch's, then MIDI's (CC 20..26) */
static void fx_from(const uint8_t *p)        /* the patch's effects, to the effects */
{
    fx_set_t s;
    s.chorus = p[R_CHORUS];
    s.echo = p[R_ECHO];
    s.time = p[R_TIME];
    s.fract = p[R_FRACT];
    s.regen = p[R_REGEN];
    s.space = p[R_SPACE];
    s.size = p[R_SIZE];
    fxs = s;
    fx_set(&s);
    fx_tape(p[R_MODEL] == RES_TAPE ? p[R_C] : 0u);
    if (p[R_MODEL] == RES_TAPE) {                         /* a TAPE patch: the panel's deck */
        tape_set(2u, TP_REEL, p[R_DECAY] % tape_reels());
        tape_set(2u, TP_TONE, (uint32_t)p[R_BRIGHT] * 127u / 99u);
        tape_set(2u, TP_SPEED, (uint32_t)(64 + ((int32_t)p[R_HARD] - 50) / 2));
        tape_set(2u, TP_REVERSE, p[R_A] >= 50u ? 127u : 0u);
        tape_set(2u, TP_ONESHOT, p[R_B] >= 50u ? 127u : 0u);
        tape_set(2u, TP_LEVEL, 40u + p[R_LEVEL]);
        tape_set(2u, TP_ROOM, (uint32_t)p[R_SPACE] * 127u / 99u);
        tape_set(2u, TP_ECHO, (uint32_t)p[R_ECHO] * 127u / 99u);
    }
}

static uint8_t panel_tape;                   /* the panel's patch is a TAPE (the audio side's copy) */
static void tape_midi(uint32_t deck, uint32_t st, uint32_t d1, uint32_t d2)   /* channels 5 and 6: the decks */
{
    static const uint8_t CC[][2] = {{16, TP_REEL}, {17, TP_SPEED}, {18, TP_REVERSE}, {19, TP_ONESHOT}, {28, TP_SLICE},
                                    {74, TP_TONE}, {30, TP_CLEAN}, {7, TP_LEVEL}, {10, TP_PAN}, {91, TP_ROOM}, {94, TP_ECHO}};
    uint32_t i;
    if (st == 0x90u && d2)
        tape_note_on(deck, d1, d2);
    else if (st == 0x80u || st == 0x90u)
        tape_note_off(deck, d1);
    else if (st == 0xC0u)
        tape_set(deck, TP_REEL, d1 % tape_reels());
    else if (st == 0xB0u) {
        for (i = 0; i < sizeof CC / sizeof CC[0]; i++)
            if (CC[i][0] == d1)
                tape_set(deck, CC[i][1], d2);
        if (d1 == 120u || d1 == 123u)
            tape_all_off();
    }
}

/* ----------------------------------------------------------- the arpeggiator ---
 * The keys held (the panel's and MIDI channel 1's), played one at a time. Its settings are the main loop's to write
 * (a byte each); everything else is the audio side's. A step starts at a block's edge: within 6 ms of its time. */
enum { ARP_OFF, ARP_UP, ARP_DOWN, ARP_UPDOWN, ARP_RANDOM, ARP_MODES };
static volatile uint8_t arp_mode, arp_bpm = 120, arp_div = 3, arp_oct = 1, arp_len = 60;   /* (arp_len: a note's length, % of a step: MIDI's) */
#define ARP_MAX 12u
static uint8_t arp_n, arp_note[ARP_MAX], arp_vel[ARP_MAX], arp_sound = 255;
static uint32_t arp_step, arp_rng = 2463534242u;
static float arp_t, arp_gate;


/* ------------------------------------------------------------- the sequencer ---
 * Five tracks: the four parts and the kit (a track's number is its part's). A pattern is up to 64 sixteenths a track,
 * each track its own length; a step holds up to four notes, a length and a chance. Four patterns; the next one starts
 * on the bar. Steps are played, and what is played is written, on the audio side: a step starts inside the block, at
 * its own sample (app_render cuts the block there). The main loop edits steps a byte at a time. */
#define SQ_TRACKS 5u
#define SQ_STEPS 64u
#define SQ_PATS 4u
#define SQ_NOTES 4u
#define SQ_KIT RES_KITPART
/* the song: up to 16 slots played in order, each a pattern and how many times it goes round (a byte: 0 empty, else
 * the pattern + 1 and, from bit 3, the repeats - 1). A time round is the pattern's longest track, in whole bars. */
#define SQ_SONG 16u
enum { SONG_OFF, SONG_LOOP, SONG_ONCE, SONG_MODES };
typedef struct {
    uint8_t note[SQ_NOTES], vel[SQ_NOTES];               /* vel 0: no note there */
    uint8_t len, miss;                                   /* quarter steps; how often it stays silent, % */
} sq_step_t;
typedef struct {
    sq_step_t st[SQ_TRACKS][SQ_STEPS];
} sq_pat_t;
static sq_pat_t sq_pat[SQ_PATS] PLAT_POOL;
static uint8_t on_part[128] PLAT_POOL;                   /* the part a sounding key's note went to */
static struct {                                          /* what is saved beside the patterns */
    uint8_t ver, bpm, swing, patch[SQ_TRACKS], level[SQ_TRACKS], len[SQ_PATS][SQ_TRACKS];
    uint8_t song[SQ_SONG], song_mode;                    /* the song (below): added after the first build's 33 bytes */
} sq;
static volatile uint8_t sq_on, sq_rec, sq_trk, sq_patn, sq_next, sq_mute, sq_touch, sq_pdirty, sq_ext;
static volatile uint32_t sq_tick;                        /* steps started since PLAY */
static volatile uint32_t sq_base;                        /* the step the pattern last started from (the song's slot began) */
static volatile uint8_t sq_song_at, sq_song_cur;         /* the slot that plays; the slot chosen on the panel (PLAY starts there) */
static float sq_phase, sq_span = 1.0f, sq_since, sq_ext_left;
static uint32_t sq_clk, sq_clk_n, sq_clk_t, sq_blocks, sq_rng = 88172645u;
static struct {
    uint8_t on, trk, note;
    float left;
} sq_act[16];                                            /* the notes it holds down, and for how long yet */
static struct {
    uint8_t on, trk, note, pat, step;
    uint32_t at;
} sq_hold[8];                                            /* keys being recorded: their length is known at the release */
static struct {
    uint8_t trk, note;
    uint32_t tick;
} sq_skip[8];                                            /* notes written ahead of their step: heard already */

static void part_on(uint32_t t, uint32_t note, uint32_t vel)
{
    vis_pnote[t % RES_PARTS] = (uint8_t)note;
    if (t == 0u) {
        if (panel_tape)                                  /* the keys from F: the reel's slices (the octave: the next sixteen) */
            tape_note_on(2u, note, vel);
        else
            res_note_on(note, vel);
    } else
        res_part_note_on(t, note, vel);
}

static void part_off(uint32_t t, uint32_t note)
{
    if (t == 0u) {
        tape_note_off(2u, note);
        res_note_off(note);
    } else
        res_part_note_off(t, note);
}

static uint32_t sq_len(uint32_t p, uint32_t t)
{
    uint32_t n = sq.len[p % SQ_PATS][t % SQ_TRACKS];
    return n < 1u || n > SQ_STEPS ? 16u : n;
}

static uint32_t sq_round(uint32_t p)                     /* once round pattern p, in steps: its longest track, in whole bars */
{
    uint32_t t, m = 1;
    for (t = 0; t < SQ_TRACKS; t++)
        if (sq_len(p, t) > m)
            m = sq_len(p, t);
    return (m + 15u) & ~15u;
}

static int sq_song_find(uint32_t from)                   /* the first slot with a pattern from there on (-1: none) */
{
    for (; from < SQ_SONG; from++)
        if (sq.song[from] & 7u)
            return (int)from;
    return -1;
}

static void sq_song_go(uint32_t slot, uint32_t T)        /* the song's slot begins, at step T */
{
    sq_song_at = (uint8_t)slot;
    sq_patn = sq_next = (uint8_t)(((sq.song[slot] & 7u) - 1u) % SQ_PATS);
    sq_base = T;
    sq_touch = 0x1Fu;
}

static float sq_step_len(void) { return 44117.6f * 15.0f / (float)(arp_bpm < 40u ? 40u : arp_bpm); }

static void sq_play(uint32_t t, uint32_t note, uint32_t vel, float len)
{
    uint32_t i, pick = 0;
    for (i = 0; i < 16u; i++)
        if (sq_act[i].on && sq_act[i].trk == t && sq_act[i].note == note)
            break;
    if (i == 16u) {
        for (i = 0; i < 16u && sq_act[i].on; i++)
            if (sq_act[i].left < sq_act[pick].left)
                pick = i;
        if (i == 16u)
            i = pick;
    }
    if (sq_act[i].on)
        part_off(sq_act[i].trk, sq_act[i].note);
    sq_act[i].on = 1;
    sq_act[i].trk = (uint8_t)t;
    sq_act[i].note = (uint8_t)note;
    sq_act[i].left = len;
    part_on(t, note, vel);
}

static void sq_start(void)
{
    uint32_t i;
    for (i = 0; i < 8u; i++)
        sq_skip[i].tick = 0u;
    sq_tick = 0u;
    sq_base = 0u;
    sq_clk = 0u;
    if (sq.song_mode) {                                  /* the song: from the slot chosen, or the first after it, or the first */
        int at = sq_song_find(sq_song_cur);
        if (at < 0)
            at = sq_song_find(0u);
        if (at >= 0)
            sq_song_go((uint32_t)at, 0u);
    }
    sq_phase = sq_ext ? 1e9f : 0.0f;                     /* (a clock from outside: step 1 on its next tick) */
    sq_since = 0.0f;
    sq_on = 1;
}

static void sq_stop(void)
{
    uint32_t i;
    sq_on = 0;
    sq_rec = 0;
    for (i = 0; i < 16u; i++)
        if (sq_act[i].on) {
            part_off(sq_act[i].trk, sq_act[i].note);
            sq_act[i].on = 0;
        }
    for (i = 0; i < 8u; i++)
        sq_hold[i].on = 0;
}

static void sq_fire(void)                                /* the next step of every track, now */
{
    uint32_t T = sq_tick, t, k, i, p;
    const float step = sq_step_len(), sw = 0.01f * (float)(sq.swing < 50u ? 50u : sq.swing > 75u ? 75u : sq.swing);
    if (sq.song_mode && (sq.song[sq_song_at] & 7u) &&
        T - sq_base >= sq_round(sq_patn) * ((uint32_t)(sq.song[sq_song_at] >> 3) + 1u)) {   /* the slot has had its rounds */
        int at = sq_song_find((uint32_t)sq_song_at + 1u);
        if (at < 0) {                                    /* the end: once, or round again */
            if (sq.song_mode == SONG_ONCE) {
                sq_stop();
                return;
            }
            at = sq_song_find(0u);
        }
        sq_song_go((uint32_t)at, T);
    } else if (((T - sq_base) & 15u) == 0u && sq_next != sq_patn) {   /* the pattern asked for: on the bar */
        sq_patn = sq_next;
        sq_touch = 0x1Fu;
    }
    p = sq_patn;
    for (t = 0; t < SQ_TRACKS; t++) {
        const sq_step_t *s = &sq_pat[p].st[t][(T - sq_base) % sq_len(p, t)];
        if (sq_mute >> t & 1u)
            continue;
        if (s->miss) {
            sq_rng ^= sq_rng << 13;
            sq_rng ^= sq_rng >> 17;
            sq_rng ^= sq_rng << 5;
            if (sq_rng % 100u < s->miss)
                continue;
        }
        for (k = 0; k < SQ_NOTES; k++) {
            if (!s->vel[k])
                continue;
            for (i = 0; i < 8u; i++)
                if (sq_skip[i].tick == T + 1u && sq_skip[i].trk == t && sq_skip[i].note == s->note[k])
                    break;
            if (i < 8u) {                                /* played a moment ago, early: it sounds already */
                sq_skip[i].tick = 0u;
                continue;
            }
            sq_play(t, s->note[k], s->vel[k], (float)(s->len ? s->len : 4u) * 0.25f * step);
        }
    }
    sq_span = 2.0f * step * (T & 1u ? 1.0f - sw : sw);   /* swing: the even steps long, the odd ones short */
    sq_since = 0.0f;
    sq_tick = T + 1u;
}

static uint32_t sq_advance(uint32_t n)                   /* what is due, started; how much to render before the next */
{
    uint32_t i, m = n;
    for (i = 0; i < 16u; i++)
        if (sq_act[i].on && sq_act[i].left <= 0.0f) {
            part_off(sq_act[i].trk, sq_act[i].note);
            sq_act[i].on = 0;
        }
    if (sq_on) {
        if (sq_phase < 16.0f) {
            sq_fire();                                   /* (a song played once may stop here) */
            sq_phase = sq_ext ? 1e9f : sq_phase + sq_span;   /* (a clock from outside: its sixth tick sets the next) */
        }
        if (sq_phase < (float)n) {
            m = (uint32_t)sq_phase;
            if (n - m < 16u)
                m = n;
        }
        sq_phase -= (float)m;
        sq_since += (float)m;
    }
    for (i = 0; i < 16u; i++)
        if (sq_act[i].on)
            sq_act[i].left -= (float)m;
    return m;
}

static float sq_frac(void)                               /* how far into the sounding step */
{
    float f = sq_since / (sq_span > 1.0f ? sq_span : 1.0f);
    return f > 1.0f ? 1.0f : f;
}

static void sq_rec_on(uint32_t t, uint32_t note, uint32_t vel)   /* a key played while recording: to the nearest step */
{
    uint32_t p = sq_patn, T, k, at = SQ_NOTES, i;
    sq_step_t *s;
    if (sq_tick == 0u || sq_frac() > 0.5f) {             /* the step to come: it is not played again when it comes */
        T = sq_tick;
        for (i = 0; i < 7u && sq_skip[i].tick > T; i++)
            ;
        sq_skip[i].tick = T + 1u;
        sq_skip[i].trk = (uint8_t)t;
        sq_skip[i].note = (uint8_t)note;
    } else
        T = sq_tick - 1u;
    s = &sq_pat[p].st[t][(T - sq_base) % sq_len(p, t)];
    for (k = 0; k < SQ_NOTES; k++)
        if (s->vel[k] && s->note[k] == note)
            at = k;
    for (k = 0; k < SQ_NOTES && at == SQ_NOTES; k++)
        if (!s->vel[k])
            at = k;
    if (at == SQ_NOTES)
        at = 0u;
    s->note[at] = (uint8_t)note;
    s->vel[at] = (uint8_t)(vel ? vel : 1u);
    s->len = 4u;
    for (i = 0; i < 7u && sq_hold[i].on; i++)
        ;
    sq_hold[i].on = 1;
    sq_hold[i].trk = (uint8_t)t;
    sq_hold[i].note = (uint8_t)note;
    sq_hold[i].pat = (uint8_t)p;
    sq_hold[i].step = (uint8_t)((T - sq_base) % sq_len(p, t));
    sq_hold[i].at = T * 4u;
    sq_touch |= (uint8_t)(1u << t);
    sq_pdirty |= (uint8_t)(1u << p);
}

static void sq_rec_off(uint32_t t, uint32_t note)        /* the key let go: the step's length */
{
    uint32_t i, k;
    for (i = 0; i < 8u; i++)
        if (sq_hold[i].on && sq_hold[i].trk == t && sq_hold[i].note == note) {
            sq_step_t *s = &sq_pat[sq_hold[i].pat].st[t][sq_hold[i].step];
            float now = sq_tick ? ((float)(sq_tick - 1u) + sq_frac()) * 4.0f : 0.0f;
            int32_t len = (int32_t)(now - (float)sq_hold[i].at + 0.5f);
            sq_hold[i].on = 0;
            for (k = 0; k < SQ_NOTES; k++)
                if (s->vel[k] && s->note[k] == note)
                    s->len = (uint8_t)(len < 1 ? 1 : len > 255 ? 255 : len);
            sq_touch |= (uint8_t)(1u << t);
        }
}

static void sq_clock(uint32_t st)                        /* MIDI's clock, Start, Continue and Stop */
{
    if (st == 0xF8u) {
#ifdef PLAT_HOST                                         /* (the simulator's time is its blocks, not the computer's clock) */
        uint32_t now = (uint32_t)((float)sq_blocks * (256.0f * 24.0f * 1000000.0f / 44117.6f));
#else
        uint32_t now = plat_midi_in_t24();
#endif
        if (sq_clk_n++ % 24u == 0u) {                    /* a beat of ticks: the tempo */
            uint32_t us = (now - sq_clk_t) / PLAT_TICKS_PER_US;
            if (sq_ext && us > 200000u && us < 1600000u)
                arp_bpm = (uint8_t)((60000000u + us / 2u) / us);
            sq_clk_t = now;
        }
        sq_ext = 1;
        sq_ext_left = 44117.6f * 0.5f;
        if (sq_on && sq_clk++ % 6u == 0u)                /* a sixteenth; the odd ones wait for the swing */
            sq_phase = sq_tick & 1u ? sq_step_len() * 0.02f * (float)((sq.swing < 50u ? 50u : sq.swing > 75u ? 75u : sq.swing) - 50u) : 0.0f;
    } else if (st == 0xFAu || (st == 0xFBu && !sq_on))
        sq_start();
    else if (st == 0xFCu)
        sq_stop();
}

static void play_on(uint32_t note, uint32_t vel)      /* a key's note (or the arpeggiator's): to the track chosen */
{
    uint32_t t = sq_trk < SQ_TRACKS ? sq_trk : 0u;
    note &= 127u;
    part_on(t, note, vel);
    on_part[note] = (uint8_t)t;
    if (t != SQ_KIT)
        vis_note = (uint8_t)note;
    if (sq_rec) {
        if (!sq_on)                                      /* armed and stopped: the first note starts it, on step 1 */
            sq_start();
        sq_rec_on(t, note, vel);
    }
}

static void play_off(uint32_t note)
{
    note &= 127u;
    part_off(on_part[note], note);
    sq_rec_off(on_part[note], note);
}

static void key_on(uint32_t note, uint32_t vel)
{
    uint32_t i, k;
    if (!arp_mode) {
        play_on(note, vel);
        return;
    }
    for (i = 0; i < arp_n; i++)
        if (arp_note[i] == note)
            return;
    if (arp_n >= ARP_MAX)
        return;
    for (i = 0; i < arp_n && arp_note[i] < note; i++)    /* kept in order, low to high */
        ;
    for (k = arp_n; k > i; k--) {
        arp_note[k] = arp_note[k - 1u];
        arp_vel[k] = arp_vel[k - 1u];
    }
    arp_note[i] = (uint8_t)note;
    arp_vel[i] = (uint8_t)vel;
    if (arp_n++ == 0u) {                                 /* the first key: it starts now */
        arp_step = 0u;
        arp_t = 0.0f;
    }
}

static void key_off(uint32_t note)
{
    uint32_t i, k;
    for (i = 0; i < arp_n; i++)
        if (arp_note[i] == note) {
            for (k = i; k + 1u < arp_n; k++) {
                arp_note[k] = arp_note[k + 1u];
                arp_vel[k] = arp_vel[k + 1u];
            }
            arp_n--;
            return;
        }
    play_off(note);                                      /* (a key played before the arpeggiator was turned on) */
}

static void arp_stop(void)
{
    if (arp_sound != 255u)
        play_off(arp_sound);
    arp_sound = 255u;
}

static void arp_run(uint32_t n)
{
    static const float BEATS[6] = {1.0f, 0.5f, 1.0f / 3.0f, 0.25f, 1.0f / 6.0f, 0.125f};   /* 1/4 1/8 1/8T 1/16 1/16T 1/32 */
    uint32_t mode = arp_mode, total, k;
    float len;
    if (!mode || !arp_n) {
        arp_stop();
        if (!mode)
            arp_n = 0;
        return;
    }
    len = 44117.6f * 60.0f / (float)(arp_bpm < 40u ? 40u : arp_bpm) * BEATS[arp_div % 6u];
    if (arp_sound != 255u && arp_len < 100u && (arp_gate -= (float)n) <= 0.0f)
        arp_stop();
    if ((arp_t -= (float)n) > 0.0f)
        return;
    arp_t = arp_t + len < 0.0f ? len : arp_t + len;
    arp_stop();
    total = (uint32_t)arp_n * (arp_oct < 1u ? 1u : arp_oct > 3u ? 3u : arp_oct);
    if (mode == ARP_UP)
        k = arp_step % total;
    else if (mode == ARP_DOWN)
        k = total - 1u - arp_step % total;
    else if (mode == ARP_UPDOWN) {
        uint32_t per = total > 1u ? 2u * total - 2u : 1u, q = arp_step % per;
        k = q < total ? q : per - q;
    } else {
        arp_rng ^= arp_rng << 13;
        arp_rng ^= arp_rng >> 17;
        arp_rng ^= arp_rng << 5;
        k = arp_rng % total;
    }
    arp_step++;
    {
        uint32_t note = (uint32_t)arp_note[k % arp_n] + 12u * (k / arp_n);
        while (note > 127u)
            note -= 12u;
        play_on(note, arp_vel[k % arp_n]);
        arp_sound = (uint8_t)note;
        arp_gate = 0.01f * (float)arp_len * len;
    }
}

static uint8_t bend_range[RES_PARTS] = {2, 2, 2, 2, 2}, rpn_bend[16];   /* semitones; RPN 0 chosen on the channel */
static void midi_in(void)                    /* audio interrupt */
{
    uint32_t pkt;
    int port;
    while (plat_midi_in(&pkt, &port)) {
        uint32_t st = (pkt >> 8) & 0xF0u, ch = (pkt >> 8) & 0x0Fu, d1 = (pkt >> 16) & 0x7Fu, d2 = (pkt >> 24) & 0x7Fu;
        /* channels 1..4: parts 0..3 (1's notes: as the panel's keys, to the track chosen); channel 10: the kit */
        uint32_t prt = ch == 9u ? RES_KITPART : ch < 4u ? ch : 0u;
        if (st == 0xF0u) {                                    /* the clock and the transport (the rest: not ours) */
            sq_clock(0xF0u | ch);
            continue;
        }
        if (ch == 4u || ch == 5u) {
            tape_midi(ch - 4u, st, d1, d2);
            continue;
        }
        if (prt == 0u && (st == 0x90u || st == 0x80u)) {      /* the panel's part: as its keys (the tape, the arpeggiator) */
            if (st == 0x90u && d2)
                key_on(d1, d2);
            else
                key_off(d1);
            continue;
        }
        if (st == 0xE0u) {                                    /* pitch bend */
            res_part_bend(prt, (float)((int32_t)(d2 << 7 | d1) - 8192) * (1.0f / 8192.0f) * (float)bend_range[prt]);
            continue;
        }
        if (st == 0x90u && d2) {
            res_part_note_on(prt, d1, d2);
            vis_pnote[prt] = (uint8_t)d1;
            if (prt != RES_KITPART)
                vis_note = (uint8_t)d1;
        }
        else if (st == 0x80u || st == 0x90u)
            res_part_note_off(prt, d1);
        else if (st == 0xA0u)
            res_part_pressure(prt, d1, (float)d2 * (1.0f / 127.0f));
        else if (st == 0xD0u)
            res_part_pressure(prt, 128u, (float)d1 * (1.0f / 127.0f));
        else if (st == 0xC0u && d1 < NPATCH) {
            if (prt == 0u)
                midi_pc = (uint8_t)(d1 + 1u);            /* the panel follows: the main loop's */
            else if (prt < RES_KITPART)
                res_part_patch(prt, bank[d1]);
        } else if (st == 0xB0u) {
            if (d1 == 1u)
                res_part_pressure(prt, 128u, (float)d2 * (1.0f / 127.0f));
            else if (d1 >= 80u && d1 <= 84u && prt == 0u) {   /* the arpeggiator: mode, tempo, step, octaves, length */
                if (d1 == 80u) arp_mode = (uint8_t)(d2 < ARP_MODES ? d2 : ARP_MODES - 1u);
                else if (d1 == 81u) arp_bpm = (uint8_t)(40u + d2);
                else if (d1 == 82u) arp_div = (uint8_t)(d2 > 5u ? 5u : d2);
                else if (d1 == 83u) arp_oct = (uint8_t)(d2 < 1u ? 1u : d2 > 3u ? 3u : d2);
                else arp_len = (uint8_t)(d2 < 10u ? 10u : d2 > 100u ? 100u : d2);
            }
            else if (d1 == 85u)                  /* how far the part steps back under the kick */
                res_part_duck(prt, d2);
            else if (d1 == 86u)                  /* how long it takes to come back (every part's) */
                res_duck_time(d2);
            else if (d1 == 64u)                  /* the sustain pedal */
                res_part_sustain(prt, d2 >= 64u);
            else if (d1 == 101u || d1 == 100u)   /* RPN 0: the bend's range, set by data entry (CC 6), in semitones */
                rpn_bend[ch] = (uint8_t)(d2 == 0u ? rpn_bend[ch] | (d1 == 101u ? 1u : 2u) : 0u);
            else if (d1 == 6u) {
                if (rpn_bend[ch] == 3u)
                    bend_range[prt] = (uint8_t)(d2 > 24u ? 24u : d2);
            }
            else if (d1 == 7u)
                res_part_volume(prt, d2);
            else if (d1 == 10u)
                res_part_pan(prt, d2);
            else if (d1 == 91u)                  /* a part's way into the room; the panel's part: the patch's SPACE */
                res_part_send(prt, (int)d2);
            else if (d1 == 27u)                  /* a part's notes spread left and right */
                res_part_spread(prt, d2);
            else if (d1 == 94u)                  /* a part's way into the delay */
                res_part_echo(prt, d2);
            else if (d1 >= 20u && d1 <= 26u) {   /* the effects themselves, 0..99, until the panel's patch changes */
                uint8_t v = (uint8_t)(d2 > 99u ? 99u : d2);
                if (d1 == 20u) fxs.chorus = v;
                else if (d1 == 21u) fxs.echo = v;
                else if (d1 == 22u) fxs.time = v;
                else if (d1 == 23u) fxs.fract = v;
                else if (d1 == 24u) fxs.regen = v;
                else if (d1 == 25u) fxs.space = v;
                else fxs.size = v;
                fx_set(&fxs);
            }
            else if (d1 == 74u)                  /* a part's colour: the filter's corner, resonance and kind; the crusher */
                res_part_colour(prt, RES_COL_CUT, d2);
            else if (d1 == 71u)
                res_part_colour(prt, RES_COL_RES, d2);
            else if (d1 == 75u)
                res_part_colour(prt, RES_COL_MODE, d2);
            else if (d1 == 76u)
                res_part_colour(prt, RES_COL_CRUSH, d2);
            else if (d1 == 77u)                  /* drive: the part through an overdriven amplifier */
                res_part_colour(prt, RES_COL_DRIVE, d2);
            else if (d1 == 30u)                  /* a part past the tape, not through it */
                res_part_clean(prt, d2 >= 64u);
            else if (d1 == 121u) {
                res_part_reset(prt);
                res_part_bend(prt, 0.0f);
                res_part_sustain(prt, 0);
                res_part_duck(prt, prt == 0u ? 0u : 38u);
            }
            else if (d1 == 29u)                  /* the tape: wow, flutter, drift, hiss on everything */
                fx_tape(d2);
            else if (d1 == 66u) {                /* the middle pedal: the room held */
                frozen = d2 >= 64u;
                fx_freeze(frozen);
            } else if (d1 == 120u || d1 == 123u)
                res_all_off();
            else if (d1 == 119u)
                stats_req = 1;
        }
    }
}

static res_bus_t mix, mix2;
static float outl[APP_BLOCK], outr[APP_BLOCK];
static uint32_t job_n;
static uint8_t two_cores;

static void half_job(uint32_t arg)           /* the odd voices: on the second core when it runs */
{
    (void)arg;
    res_render_half(&mix2, job_n, 1u);
}

void app_render(int32_t *lr, uint32_t n, uint32_t master_q12)
{
    float gain = (float)master_q12 * (8300000.0f / 4096.0f);
    while (ev_r != ev_w) {
        ev_t e = evq[ev_r];
        ev_r = (ev_r + 1u) % NEV;
        if (e.type == AEV_ON)
            key_on(e.a, e.b);
        else if (e.type == AEV_OFF)
            key_off(e.a);
        else if (e.type == AEV_PATCH && e.b && e.b < SQ_KIT) {   /* a track's sound: its part's patch, and its way into the delay */
            res_part_patch(e.b, bank[e.a % NPATCH]);
            res_part_echo(e.b, (uint32_t)bank[e.a % NPATCH][R_ECHO] * 127u / 99u);
        } else if (e.type == AEV_PATCH) {
            res_patch(bank[e.a % NPATCH]);
            fx_from(bank[e.a % NPATCH]);
            panel_tape = bank[e.a % NPATCH][R_MODEL] == RES_TAPE;
        } else if (e.type == AEV_BYTE && (e.b >> 8) && (e.b >> 8) < SQ_KIT) {
            res_part_patch(e.b >> 8, bank[sq.patch[e.b >> 8] % NPATCH]);
            res_part_echo(e.b >> 8, (uint32_t)bank[sq.patch[e.b >> 8] % NPATCH][R_ECHO] * 127u / 99u);
        } else if (e.type == AEV_BYTE) {
            res_patch_byte(e.b & 255u, e.a);
            fx_from(bank[sq.patch[0] % NPATCH]);
            panel_tape = bank[sq.patch[0] % NPATCH][R_MODEL] == RES_TAPE;
        } else if (e.type == AEV_PLAY) {
            if (e.a)
                sq_start();
            else
                sq_stop();
        } else if (e.type == AEV_LEVEL)
            res_part_volume(e.b, e.a);
        else if (e.type == AEV_FREEZE)
            fx_freeze(e.a);
        else if (e.type == AEV_PRESS)
            res_pressure(e.a, (float)e.b * (1.0f / 127.0f));
        else {
            res_all_off();
            tape_all_off();
            arp_n = 0;
            arp_sound = 255u;
        }
    }
    midi_in();
    if (n > APP_BLOCK)
        n = APP_BLOCK;
    arp_run(n);
    sq_blocks++;
    if (sq_ext && (sq_ext_left -= (float)n) <= 0.0f) {   /* the clock from outside has stopped: its own again */
        sq_ext = 0;
        if (sq_phase > sq_span)
            sq_phase = sq_span;
    }
    while (n) {                                          /* a step that starts inside the block: the block in two */
        uint32_t m = sq_advance(n);
        res_begin();
        job_n = m;
        {
            int on2 = two_cores && plat_cpu2_on() && plat_cpu2_run(half_job, 0);
            res_render_half(&mix, m, 0u);
            if (!on2 || plat_cpu2_wait() != 0)
                half_job(0);
        }
        res_finish(&mix, &mix2, m);
        tape_render(&mix, m);
        fx_render(mix.a, mix.b, mix.d, mix.c, mix.e, outl, outr, m);
        fx_out(outl, outr, mix.x, mix.y, lr, m, gain);
        lr += 2u * m;
        n -= m;
    }
    voices_now = res_active() + tape_active();
}

void app_panic(void)
{
    sq_stop();
    res_all_off();
}

/* ---------------------------------------------------------------- patches --- */
typedef struct {
    const char *name;
    uint8_t v[17];                           /* model .. chorus, level, octave (dsp/res.h) */
} factory_t;

static const factory_t FACTORY[] = {
#include "presets.inc"
};
#define NFACTORY (sizeof FACTORY / sizeof FACTORY[0])

static void factory_bank(void)
{
    uint32_t n, k;
    for (n = 0; n < NPATCH; n++) {
        const factory_t *f = &FACTORY[n % NFACTORY];
        const char *s = n < NFACTORY ? f->name : "INIT";
        uint8_t *p = bank[n];
        for (k = 0; k < RES_PATCH; k++)
            p[k] = 0;
        if (n < NFACTORY)
            for (k = 0; k < 17u; k++)
                p[k] = f->v[k];
        else
            p[R_DECAY] = p[R_BRIGHT] = p[R_HARD] = p[R_SIZE] = p[R_TIME] = 60, p[R_REGEN] = 45, p[R_LEVEL] = 60, p[R_OCT] = 2;
        for (k = 0; k < 10u; k++)
            p[RES_NAME + k] = (uint8_t)(*s ? *s++ : ' ');
        res_sanitize(p);
    }
}

#define SQ_PROJECTS 4u
static uint8_t sq_proj, sq_sdirty;           /* the project open; its settings changed since they were saved */
static uint32_t proj_obj(uint32_t p, uint32_t j)   /* project p's object j: 0 its settings, 1..4 its patterns */
{
    return (p == 0u ? (uint32_t)OBJ_PROJ1 : (uint32_t)OBJ_PROJ2 + (p - 1u) * 5u) + j;
}

static void sq_read(uint32_t p)              /* project p from the flash: its patterns and settings, or empty ones */
{
    static const uint8_t PATCH0[SQ_TRACKS] = {0, 48, 62, 26, 0};   /* (2: SUB BASS, 3: WARM KEYS, 4: KALIMBA) */
    uint32_t i, t;
    uint8_t *raw = (uint8_t *)sq_pat;
    for (i = 0; i < SQ_PATS; i++)
        if (plat_store_load(proj_obj(p, 1u + i), &sq_pat[i], sizeof sq_pat[i]) != (int)sizeof sq_pat[i])
            for (t = 0; t < sizeof sq_pat[i]; t++)
                raw[i * sizeof sq_pat[i] + t] = 0;
    t = (uint32_t)plat_store_load(proj_obj(p, 0u), &sq, sizeof sq);
    if (t == 33u)                            /* the first build's settings: no song yet */
        for (i = 0; i <= SQ_SONG; i++)
            sq.song[i] = 0;                  /* (song_mode is the byte after the slots) */
    if ((t != sizeof sq && t != 33u) || sq.ver != 1u) {
        for (i = 0; i <= SQ_SONG; i++)
            sq.song[i] = 0;
        sq.ver = 1;
        sq.bpm = 120;
        sq.swing = 50;
        for (t = 0; t < SQ_TRACKS; t++) {
            sq.patch[t] = PATCH0[t];
            sq.level[t] = 100;
            for (i = 0; i < SQ_PATS; i++)
                sq.len[i][t] = 16;
        }
    }
    for (t = 0; t < SQ_TRACKS; t++)
        sq.patch[t] = (uint8_t)(sq.patch[t] % NPATCH);
    sq_proj = (uint8_t)p;
    sq_pdirty = sq_sdirty = 0;
}

static int sq_write(void)                    /* the open project to the flash: what has changed (0: done) */
{
    uint32_t i, bad = 0;
    sq.bpm = arp_bpm;
    bad |= plat_store_save(proj_obj(sq_proj, 0u), &sq, sizeof sq) != 0;
    for (i = 0; i < SQ_PATS; i++)
        if (sq_pdirty >> i & 1u)
            bad |= plat_store_save(proj_obj(sq_proj, 1u + i), &sq_pat[i], sizeof sq_pat[i]) != 0;
    if (!bad)
        sq_pdirty = sq_sdirty = 0;
    return (int)bad;
}

static void sq_load(void)                    /* at the start: the project that was open */
{
    uint32_t i;
    uint8_t set[2];
    sq_read(plat_store_load(OBJ_SET, set, sizeof set) == (int)sizeof set && set[0] == 1u && set[1] < SQ_PROJECTS ? set[1] : 0u);
    arp_bpm = (uint8_t)clamp(sq.bpm, 40, 240);
    for (i = 0; i < 16u; i++)
        sq_act[i].on = 0;
    for (i = 0; i < 8u; i++)
        sq_hold[i].on = 0;
    sq_on = sq_rec = sq_trk = sq_patn = sq_next = sq_mute = sq_touch = sq_ext = sq_song_at = sq_song_cur = 0;
    sq_base = 0;
}

void app_init(void)
{
    uint32_t n;
    dirty = page = 0;
    octave = 0;
    res_init(pool);
    tape_init();
    fx_init(room, echo, cho);
    frozen = 0;
    if (plat_store_load(OBJ_BANK, bank[0], sizeof bank) != (int)sizeof bank)
        factory_bank();
    for (n = 0; n < NPATCH; n++)
        res_sanitize(bank[n]);
    sq_load();
    cur = sq.patch[0];
    res_patch(bank[cur]);
    fx_from(bank[cur]);
    panel_tape = bank[cur][R_MODEL] == RES_TAPE;
    for (n = 1; n < SQ_KIT; n++) {
        res_part_patch(n, bank[sq.patch[n]]);
        res_part_echo(n, (uint32_t)bank[sq.patch[n]][R_ECHO] * 127u / 99u);
    }
    for (n = 0; n < SQ_TRACKS; n++)
        if (sq.level[n] != 100u)
            res_part_volume(n, sq.level[n]);
    two_cores = plat_cpu2_set(1) == 0;
}

/* --------------------------------------------------------------------- UI --- */
static struct {
    char msg[2][24];
    uint32_t msg_until;
    uint32_t keys, btn;
    uint8_t press[NKEYS];
    uint8_t knote[NKEYS];                  /* the note a held key sounds (255: none: it is a step, or a mute) */
    uint8_t redraw;
    uint8_t view, all, home_used, lane_at;   /* the plate: VIEW_*; all parts shown now; (HOME was a project's); the strip to draw */
    uint32_t multi_t, lane_t;                /* when a part other than the chosen one last sounded; the strips' last round */
    uint8_t seqv, song, scur, song_seen, on_seen, pg, lane, rows;   /* (song: the sequencer's second view, its slots) */
    uint8_t dummy_;          /* the sequencer's view: its page of 16, the kit's drum, rows to draw again */
    uint8_t st_key, st_idx, st_made, st_used;   /* the step held (st_key 255: none) */
    uint8_t rec_done, spoke, mem_n[SQ_TRACKS], mem_note[SQ_TRACKS][SQ_NOTES], mem_vel[SQ_TRACKS][SQ_NOTES];
    int8_t mark[SQ_TRACKS];                /* where each row's playhead is drawn (-1: nowhere) */
    uint32_t st_t0, rec_t0, mark_tick, auto_t;
} ui;
enum { VIEW_AUTO, VIEW_ALL, VIEW_ONE, VIEWS };
static const uint8_t WHITE_K[16] = PLAT_WHITE_KEYS, BLACK_K[11] = PLAT_BLACK_KEYS;
static const uint8_t LANE[11] = {0, 2, 6, 10, 3, 1, 4, 5, 7, 9, 8};   /* the black keys' drums: kick, snare, hat, open hat, clap... */
static const char *const DRUM_NAME[12] = {"KICK", "RIM", "SNARE", "CLAP", "SHAKER", "LOW TOM", "HAT", "MID TOM", "CRASH", "HIGH TOM", "OPEN HAT", "RIDE"};
static const uint8_t KIT_PATCH[RES_PATCH] = {RES_KIT, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 60, 2, 0, 'K', 'I', 'T', ' ', ' ', ' ', ' ', ' ', ' ', ' '};
#define TRK ((uint32_t)sq_trk)
static const uint8_t *cur_patch(void) { return TRK == SQ_KIT ? KIT_PATCH : bank[cur]; }   /* the chosen track's sound */

static uint32_t key_index(const uint8_t *tab, uint32_t n, uint32_t k)   /* key k among the white (or black) keys; n: not one */
{
    uint32_t i;
    for (i = 0; i < n && tab[i] != k; i++)
        ;
    return i;
}

static const char *const MODEL_NAME[RES_MODELS] = {"STRING", "GONG", "BOWL", "DRUM", "KIT", "TAPE"};
#define NPAGE 5u
#define NKNOB (NPAGE * 4u)
static const char *const KNOB_NAME[RES_MODELS][8] = {
    {"DECAY", "BRIGHT", "PLUCK", "TENSION", "BUZZ", "STIFF", "BODY", "CHORUS"},
    {"DECAY", "BRIGHT", "MALLET", "BLOOM", "INHARM", "SIZE", "BOW", "CHORUS"},
    {"DECAY", "BRIGHT", "MALLET", "BOW", "BEAT", "MATERIAL", "ATTACK", "CHORUS"},
    {"DECAY", "OVERTONE", "SNAP", "FALL", "NOISE", "COLOUR", "N.DECAY", "CHORUS"},
    {"-", "-", "-", "-", "-", "-", "-", "CHORUS"},
    {"REEL", "TONE", "SPEED", "REVERSE", "HOLD", "WOW", "-", "-"}};
static const char *const FX_NAME[8] = {"ECHO", "TIME", "FRACTURE", "REGEN", "ROOM", "SIZE", "LEVEL", "OCTAVE"};
static const char *const PAGE_NAME[NPAGE] = {"SOUND 1", "SOUND 2", "FRACTURE", "ROOM", "ARP"};
#define PAGE_ARP 4u                    /* the arpeggiator's page: the instrument's, not the sound's (not saved) */
static const char *const ARP_KNOB[4] = {"MODE", "TEMPO", "STEP", "OCTAVES"};
static const char *const ARP_MODE[ARP_MODES] = {"OFF", "UP", "DOWN", "UP DOWN", "RANDOM"};
static const char *const ARP_STEP[6] = {"1/4", "1/8", "1/8T", "1/16", "1/16T", "1/32"};
static uint8_t arp_last = ARP_UP;
static const uint8_t KNOB_AT[NKNOB] = {R_DECAY, R_BRIGHT, R_HARD, R_A, R_B, R_C, R_D, R_CHORUS,
                                       R_ECHO, R_TIME, R_FRACT, R_REGEN, R_SPACE, R_SIZE, R_LEVEL, R_OCT, 0, 0, 0, 0};

static void text_cat(char *d, const char *s)
{
    while (*d)
        d++;
    while (*s)
        *d++ = *s++;
    *d = 0;
}

static void int_text(int32_t v, char *b)
{
    char t[12];
    int n = 0;
    uint32_t u = (uint32_t)(v < 0 ? -v : v);
    do
        t[n++] = (char)('0' + u % 10u);
    while ((u /= 10u) && n < 11);
    if (v < 0)
        *b++ = '-';
    while (n)
        *b++ = t[--n];
    *b = 0;
}

void app_say(const char *a, const char *b)
{
    uint32_t i;
    for (i = 0; i < 23u && a && a[i]; i++)
        ui.msg[0][i] = a[i];
    ui.msg[0][i] = 0;
    for (i = 0; i < 23u && b && b[i]; i++)
        ui.msg[1][i] = b[i];
    ui.msg[1][i] = 0;
    ui.msg_until = plat_ms() + 1300u;
    ui.redraw = 1;
    if (ann_on()) {                          /* and to a screen reader (announce.c, fm1-reader) */
        char t[52];
        t[0] = 0;
        text_cat(t, ui.msg[0]);
        text_cat(t, " ");
        text_cat(t, ui.msg[1]);
        ann_say(t, 0, ANN_NOW);
    }
}

static void sq_changed(void)                 /* a setting of the project's changed: saved by itself in a moment */
{
    sq_sdirty = 1;
    ui.auto_t = plat_ms();
}

static void project_open(uint32_t p)         /* another of the four projects: this one saved first, if it changed */
{
    uint32_t t;
    uint8_t set[2] = {1, (uint8_t)p};
    char n[2] = {(char)('1' + p), 0};
    if (sq_on) {                             /* (the flash is not written or read through while it plays) */
        app_say("STOP", "TO CHANGE");
        return;
    }
    if ((sq_pdirty || sq_sdirty) && sq_write()) {
        app_say("SAVE", "FAILED");
        return;
    }
    sq_read(p);
    plat_store_save(OBJ_SET, set, sizeof set);
    arp_bpm = (uint8_t)clamp(sq.bpm, 40, 240);
    sq_patn = sq_next = sq_mute = 0;
    ui.scur = sq_song_cur = 0;
    cur = sq.patch[TRK == SQ_KIT ? 0u : TRK];
    for (t = 0; t < SQ_KIT; t++)             /* its sounds and levels, to the parts */
        ev_push(AEV_PATCH, sq.patch[t], t);
    for (t = 0; t < SQ_TRACKS; t++)
        ev_push(AEV_LEVEL, sq.level[t], t);
    ui.pg = 0;
    ui.rows = 0x1Fu;
    ui.redraw = 1;
    app_say("PROJECT", n);
}

/* ---- for a screen reader: the screen in words, and the value a knob has just changed ---- */
static void knob_text(uint32_t k, char *t);
static void note_text(uint32_t note, char *b);

static void speak_screen(uint32_t flags, uint32_t quiet)   /* the whole screen (said once it has stood for quiet ms) */
{
    static const char *const TRACK[SQ_TRACKS] = {"TRACK 1", "TRACK 2", "TRACK 3", "TRACK 4", "KIT"};
    const uint8_t *p = cur_patch();
    char t[200], n[12];
    uint32_t k;
    if (!ann_on())
        return;
    t[0] = 0;
    if (ui.seqv && ui.song) {
        text_cat(t, "SONG. SLOT ");
        int_text((int32_t)ui.scur + 1, n);
        text_cat(t, n);
        text_cat(t, ". ");
    } else if (ui.seqv) {
        text_cat(t, "SEQUENCER. ");
        text_cat(t, TRACK[TRK]);
        text_cat(t, ". ");
    }
    if (TRK != SQ_KIT && !(ui.seqv && ui.song)) {
        text_cat(t, "SOUND ");
        int_text((int32_t)cur + 1, n);
        text_cat(t, n);
        text_cat(t, " ");
        for (k = 0; k < 10u; k++)
            n[k] = (char)p[RES_NAME + k];
        n[10] = 0;
        text_cat(t, n);
        text_cat(t, ". ");
        text_cat(t, MODEL_NAME[p[R_MODEL] % RES_MODELS]);
        text_cat(t, ". ");
    }
    if (ui.seqv) {
        n[0] = (char)('1' + sq_proj);
        n[1] = 0;
        text_cat(t, "PROJECT ");
        text_cat(t, n);
        n[0] = (char)('A' + sq_patn % SQ_PATS);
        text_cat(t, ". PATTERN ");
        text_cat(t, n);
        text_cat(t, sq_on ? ". PLAYING. " : ". STOPPED. ");
        if (sq_rec)
            text_cat(t, "RECORDING. ");
    } else {
        text_cat(t, "PAGE ");
        text_cat(t, PAGE_NAME[page % NPAGE]);
        text_cat(t, ". ");
    }
    for (k = 0; k < 4u; k++) {
        char v[40];
        knob_text(k, v);
        if (v[0]) {
            text_cat(t, v);
            text_cat(t, ". ");
        }
    }
    if (quiet)
        ann_later(t, flags, quiet, plat_ms());
    else
        ann_say(t, 0, flags);
}

static void select_patch(uint32_t n)         /* the chosen track's sound */
{
    if (TRK == SQ_KIT) {
        app_say("KIT", "ONE SET OF DRUMS");
        return;
    }
    cur = (uint8_t)(n % NPATCH);
    sq.patch[TRK] = cur;
    sq_changed();
    if (ui.keys == 0u)
        held_oct = bank[cur][R_OCT];
    ev_push(AEV_PATCH, cur, TRK);
    ui.rows |= (uint8_t)(1u << TRK);
    ui.redraw = 1;
    speak_screen(ANN_NOW, 300u);
}

static void set_byte(uint32_t at, uint32_t v)
{
    if (TRK == SQ_KIT || bank[cur][at] == v)
        return;
    bank[cur][at] = (uint8_t)v;
    ev_push(AEV_BYTE, v, at | TRK << 8);
    dirty = 1;
    ui.redraw = 1;
}

static void select_track(uint32_t t)
{
    sq_trk = (uint8_t)(t % SQ_TRACKS);
    cur = sq.patch[TRK];
    ui.pg = 0;
    ui.rows = 0x1Fu;
    ui.redraw = 1;
    speak_screen(ANN_NOW, 300u);
}

static uint32_t sq_at(uint32_t t)            /* the step track t is on */
{
    return sq_tick ? (sq_tick - 1u - sq_base) % sq_len(sq_patn, t) : 0u;
}

static uint32_t song_bars(void)              /* the song's length, in bars */
{
    uint32_t i, n = 0;
    for (i = 0; i < SQ_SONG; i++)
        if (sq.song[i] & 7u)
            n += sq_round((sq.song[i] & 7u) - 1u) / 16u * ((uint32_t)(sq.song[i] >> 3) + 1u);
    return n;
}

/* ---- steps, edited from the keys (the pattern that plays) ---- */
static sq_step_t *step_at(uint32_t idx) { return &sq_pat[sq_patn % SQ_PATS].st[TRK][idx % SQ_STEPS]; }

static int step_has(const sq_step_t *s)      /* a note there (the kit: the chosen drum) */
{
    uint32_t k;
    for (k = 0; k < SQ_NOTES; k++)
        if (s->vel[k] && (TRK != SQ_KIT || s->note[k] % 12u == ui.lane))
            return 1;
    return 0;
}

static void step_touched(void)
{
    sq_pdirty |= (uint8_t)(1u << (sq_patn % SQ_PATS));
    ui.auto_t = plat_ms();
    ui.rows |= (uint8_t)(1u << TRK);
    ui.redraw = 1;
}

static void step_clear(sq_step_t *s)
{
    uint32_t k, any = 0;
    for (k = 0; k < SQ_NOTES; k++) {
        if (TRK != SQ_KIT || s->note[k] % 12u == ui.lane)
            s->vel[k] = 0;
        any |= s->vel[k];
    }
    if (!any)
        s->len = s->miss = 0;
    step_touched();
}

static int step_put(sq_step_t *s)            /* the notes last played on the track (the kit: the chosen drum), there */
{
    uint32_t k, n = ui.mem_n[TRK];
    if (TRK == SQ_KIT) {
        for (k = 0; k < SQ_NOTES && s->vel[k]; k++)
            ;
        if (k == SQ_NOTES) {
            app_say("STEP", "FULL");
            return 0;
        }
        s->note[k] = (uint8_t)(48u + ui.lane);
        s->vel[k] = 100;
        if (!sq_on) {                        /* stopped: heard as it is set */
            ev_push(AEV_ON, 48u + ui.lane, 100);
            ev_push(AEV_OFF, 48u + ui.lane, 0);
        }
    } else
        for (k = 0; k < SQ_NOTES; k++) {
            s->note[k] = n ? ui.mem_note[TRK][k] : 60u;
            s->vel[k] = k < (n ? n : 1u) ? (n ? ui.mem_vel[TRK][k] : 100u) : 0u;
        }
    if (!s->len)
        s->len = 4;
    step_touched();
    return 1;
}

static void step_key_down(uint32_t k, uint32_t now)
{
    uint32_t w = key_index(WHITE_K, 16u, k), idx;
    sq_step_t *s;
    if (w == 16u) {                          /* a black key: the kit's drum the steps are for */
        uint32_t j = key_index(BLACK_K, 11u, k);
        if (TRK == SQ_KIT && j < 11u) {
            ui.lane = LANE[j];
            ev_push(AEV_ON, 48u + ui.lane, 100);
            ev_push(AEV_OFF, 48u + ui.lane, 0);
            ui.rows |= 1u << SQ_KIT;
            ui.redraw = 1;
        }
        return;
    }
    idx = ui.pg * 16u + w;
    if (idx >= sq_len(sq_patn, TRK))
        return;
    s = step_at(idx);
    if (ui.st_key == 255u) {                 /* the first one down: tapped, or held for the knobs */
        ui.st_made = (uint8_t)(!step_has(s) && step_put(s));
        ui.st_key = (uint8_t)k;
        ui.st_idx = (uint8_t)idx;
        ui.st_used = 0;
        ui.st_t0 = now;
    } else if (step_has(s))
        step_clear(s);
    else
        step_put(s);
}

static void step_key_up(uint32_t now)
{
    if (!ui.st_made && !ui.st_used && now - ui.st_t0 < 400u)   /* a tap on a step that was set: off */
        step_clear(step_at(ui.st_idx));
    ui.st_key = 255u;
    ui.redraw = 1;
}

static void step_knob(uint32_t k, int32_t e)   /* the held step: note, velocity, length, chance */
{
    sq_step_t *s = step_at(ui.st_idx);
    uint32_t i;
    if (!step_has(s) && !step_put(s))
        return;
    ui.st_used = 1;
    if (k == 0u && TRK != SQ_KIT) {
        for (i = 0; i < SQ_NOTES; i++)
            if (s->vel[i] && ((int32_t)s->note[i] + e < 0 || (int32_t)s->note[i] + e > 127))
                return;
        for (i = 0; i < SQ_NOTES; i++)
            if (s->vel[i])
                s->note[i] = (uint8_t)((int32_t)s->note[i] + e);
    } else if (k == 1u) {
        for (i = 0; i < SQ_NOTES; i++)
            if (s->vel[i] && (TRK != SQ_KIT || s->note[i] % 12u == ui.lane))
                s->vel[i] = (uint8_t)clamp((int32_t)s->vel[i] + e * 4, 1, 127);
    } else if (k == 2u)
        s->len = (uint8_t)clamp((int32_t)s->len + e, 1, 255);
    else if (k == 3u)
        s->miss = (uint8_t)clamp((int32_t)s->miss - e * 5, 0, 95);
    step_touched();
}

static void knob_text(uint32_t k, char *t)   /* knob k's name and value, as the screen has them ("" if it has none) */
{
    const uint8_t *p = cur_patch();
    const uint32_t m = p[R_MODEL] % RES_MODELS, q = page * 4u + k;
    char n[12];
    t[0] = n[0] = 0;
    if (ui.seqv && ui.song) {                /* the song's */
        static const char *const NAME[4] = {"PATTERN ", "REPEATS ", "SONG ", "TEMPO "};
        static const char *const MODE[SONG_MODES] = {"OFF", "ROUND", "ONCE"};
        const uint32_t e = sq.song[ui.scur % SQ_SONG];
        text_cat(t, NAME[k]);
        if (k == 0u) {
            n[0] = (e & 7u) ? (char)('A' + (e & 7u) - 1u) : 0;
            n[1] = 0;
            if (!n[0])
                text_cat(n, "NONE");
        } else if (k == 1u)
            int_text((e & 7u) ? (int32_t)(e >> 3) + 1 : 0, n);
        else if (k == 2u)
            text_cat(n, MODE[sq.song_mode % SONG_MODES]);
        else
            int_text(arp_bpm, n);
    } else if (ui.seqv && ui.st_key != 255u) {      /* the held step's */
        static const char *const NAME[4] = {"NOTE ", "VELOCITY ", "LENGTH ", "CHANCE "};
        const sq_step_t *s = step_at(ui.st_idx);
        uint32_t i, at = 0;
        for (i = 0; i < SQ_NOTES; i++)
            if (s->vel[i] && (TRK == SQ_KIT ? s->note[i] % 12u == ui.lane : !s->vel[at] || s->note[i] < s->note[at]))
                at = i;
        text_cat(t, NAME[k]);
        if (k == 0u && TRK == SQ_KIT)
            text_cat(n, DRUM_NAME[ui.lane % 12u]);
        else if (k == 0u)
            note_text(s->note[at], n);
        else if (k == 2u) {
            static const char *const Q[4] = {"", ".25", ".5", ".75"};
            int_text(s->len / 4u, n);
            text_cat(n, Q[s->len & 3u]);
        } else
            int_text(k == 1u ? (int32_t)s->vel[at] : 100 - (int32_t)s->miss, n);
    } else if (ui.seqv) {
        static const char *const NAME[4] = {"TEMPO ", "SWING ", "LENGTH ", "LEVEL "};
        const uint32_t v[4] = {arp_bpm, sq.swing, sq_len(sq_patn, TRK), sq.level[TRK]};
        text_cat(t, NAME[k]);
        int_text((int32_t)v[k], n);
    } else if (page == PAGE_ARP) {
        const uint32_t v[4] = {arp_mode, arp_bpm, arp_div, arp_oct};
        text_cat(t, ARP_KNOB[k]);
        text_cat(t, " ");
        if (k == 0u || k == 2u)
            text_cat(n, k == 0u ? ARP_MODE[arp_mode % ARP_MODES] : ARP_STEP[arp_div % 6u]);
        else
            int_text((int32_t)v[k], n);
    } else {
        const char *kn = q < 8u ? KNOB_NAME[m][q] : FX_NAME[q - 8u];
        if (!KNOB_AT[q] || kn[0] == '-' || TRK == SQ_KIT)
            return;
        text_cat(t, kn);
        text_cat(t, " ");
        if (m == RES_TAPE && q == 0u)
            text_cat(n, tape_reel_name(p[R_DECAY] % tape_reels()));
        else
            int_text((int32_t)p[KNOB_AT[q]], n);
    }
    text_cat(t, n);
}

static void octave_step(int32_t d)
{
    int32_t o = clamp(octave + d, -3, 2);
    char t[4];
    if (o == octave)
        return;
    octave = (int8_t)o;
    t[0] = o < 0 ? '-' : '+';
    t[1] = (char)('0' + (o < 0 ? -o : o));
    t[2] = 0;
    if (o == 0)
        t[0] = '0', t[1] = 0;
    app_say("OCTAVE", t);
}

static void input(void)
{
    uint32_t keys, btn = plat_buttons(), k, now = plat_ms();
    int32_t e;
    touch_poll();
    keys = touch_keys();
    if (keys == 0u && ui.keys == 0u)
        held_oct = cur_patch()[R_OCT];
    for (k = 0; k < NKEYS; k++) {            /* key 0 is F3 (MIDI 53) */
        uint32_t bit = 1u << k;
        int32_t note = clamp(53 + (int32_t)k + 12 * (octave + (int32_t)held_oct - 2), 0, 127);
        if ((keys & bit) && !(ui.keys & bit)) {
            uint32_t v = touch_vel(k), w = key_index(WHITE_K, 16u, k), held = 0, i;
            ui.knote[k] = 255u;
            if (btn >> B_HOME & 1u) {        /* HOME held: the first four white keys open the projects */
                ui.home_used = 1;
                if (w < SQ_PROJECTS)
                    project_open(w);
                continue;
            }
            if (btn >> B_GLO & 1u) {         /* GLO held: the first five white keys mute the tracks */
                if (w < SQ_TRACKS) {
                    sq_mute ^= (uint8_t)(1u << w);
                    ui.rows = 0x1Fu;
                    app_say(w == SQ_KIT ? "KIT" : w == 0u ? "TRACK 1" : w == 1u ? "TRACK 2" : w == 2u ? "TRACK 3" : "TRACK 4", sq_mute >> w & 1u ? "MUTED" : "PLAYS");
                }
                continue;
            }
            if (ui.seqv && !sq_rec) {        /* the sequencer's views: the keys are its steps, or the song's slots */
                if (!ui.song)
                    step_key_down(k, now);
                else if (w < SQ_SONG) {
                    ui.scur = sq_song_cur = (uint8_t)w;
                    ui.rows |= 3u;
                    ui.redraw = 1;
                    speak_screen(ANN_NOW, 300u);
                }
                continue;
            }
            for (i = 0; i < NKEYS; i++)
                held += ui.knote[i] != 255u;
            if (!held)                       /* the notes a tapped step gets: the last ones played together */
                ui.mem_n[TRK] = 0;
            if (ui.mem_n[TRK] < SQ_NOTES) {
                ui.mem_note[TRK][ui.mem_n[TRK]] = (uint8_t)note;
                ui.mem_vel[TRK][ui.mem_n[TRK]++] = (uint8_t)(v ? v : 100u);
            }
            if (TRK == SQ_KIT)
                ui.lane = (uint8_t)((uint32_t)note % 12u);
            ui.knote[k] = (uint8_t)note;
            ev_push(AEV_ON, (uint32_t)note, v ? v : 100u);
            plat_midi_send(0x09u | 0x90u << 8 | (uint32_t)note << 16 | (v ? v : 100u) << 24, TO_USB);
            ui.press[k] = 0;
        } else if (!(keys & bit) && (ui.keys & bit)) {
            if (ui.knote[k] != 255u) {       /* (the note it started: the octave may have moved since) */
                ev_push(AEV_OFF, ui.knote[k], 0);
                plat_midi_send(0x08u | 0x80u << 8 | (uint32_t)ui.knote[k] << 16, TO_USB);
            } else if (k == ui.st_key)
                step_key_up(now);
            ui.knote[k] = 255u;
        } else if ((keys & bit) && ui.knote[k] != 255u) {   /* held: the lean on it, to the bow */
            int32_t pr = touch_pressure(k);
            if (pr - (int32_t)ui.press[k] >= 3 || (int32_t)ui.press[k] - pr >= 3) {
                ui.press[k] = (uint8_t)pr;
                ev_push(AEV_PRESS, ui.knote[k], (uint32_t)pr);
            }
        }
    }
    if ((btn & ui.btn) >> B_REC & 1u && !ui.rec_done && now - ui.rec_t0 >= 1000u) {   /* REC held: the track's steps cleared */
        uint32_t i;
        uint8_t *raw = (uint8_t *)sq_pat[sq_patn % SQ_PATS].st[TRK];
        for (i = 0; i < sizeof sq_pat[0].st[0]; i++)
            raw[i] = 0;
        ui.rec_done = 1;
        step_touched();
        app_say(TRK == SQ_KIT ? "KIT" : "TRACK", "CLEARED");
    }
    if (!(btn >> B_REC & 1u) && (ui.btn >> B_REC & 1u) && !ui.rec_done) {   /* REC tapped: what is played is written */
        sq_rec ^= 1u;
        ui.rows = 0x1Fu;
        app_say("RECORD", sq_rec ? (sq_on ? "ON" : "PLAY TO START") : "OFF");
    }
    if ((btn & ~ui.btn) >> B_HOME & 1u)
        ui.home_used = 0;
    if ((ui.btn & ~btn) >> B_HOME & 1u && !ui.home_used) {   /* HOME tapped: the plate shows every part, or the one, or as it suits */
        static const char *const VIEW[VIEWS] = {"AUTO", "ALL PARTS", "ONE SOUND"};
        ui.view = (uint8_t)((ui.view + 1u) % VIEWS);
        app_say("VIEW", VIEW[ui.view]);
    }
    for (k = 0; k < NB; k++) {
        uint32_t bit = 1u << k;
        const int steps = ui.seqv && !ui.song && !sq_rec;
        if (!(btn & bit) || (ui.btn & bit))
            continue;
        if (k == B_OCTDN || k == B_OCTUP) {
            if (steps) {                     /* the steps shown: 16 at a time */
                ui.pg = (uint8_t)clamp((int32_t)ui.pg + (k == B_OCTUP ? 1 : -1), 0, ((int32_t)sq_len(sq_patn, TRK) - 1) / 16);
                ui.rows = 0x1Fu;
                ui.redraw = 1;
            } else
                octave_step(k == B_OCTUP ? 1 : -1);
        } else if (k == B_SEQ) {
            if (!ui.seqv)                    /* the steps, then the song, then the steps again (EDIT: back to the sound) */
                ui.seqv = 1, ui.song = 0;
            else
                ui.song ^= 1u;
            ui.st_key = 255u;
            ui.rows = 0x3Fu;
            ui.redraw = 1;
            speak_screen(ANN_NOW, 300u);
        } else if (k == B_PLAY) {
            ev_push(AEV_PLAY, !sq_on, 0);
            if (ann_on())
                ann_say(sq_on ? "SEQUENCER STOPPED" : "SEQUENCER PLAYING", 0, ANN_NOW);
        }
        else if (k == B_REC) {
            ui.rec_t0 = now;
            ui.rec_done = 0;
        } else if (k == B_EDIT) {
            if (ui.seqv)                     /* back to the sound */
                ui.seqv = ui.song = 0;
            else
                page = (uint8_t)((page + 1u) % NPAGE);
            ui.redraw = 1;
            speak_screen(ANN_NOW, 300u);
        } else if (k == B_ARP) {             /* the arpeggiator on, as it last was, and off */
            if (arp_mode) {
                arp_last = arp_mode;
                arp_mode = ARP_OFF;
            } else
                arp_mode = arp_last;
            app_say("ARP", ARP_MODE[arp_mode]);
        } else if (k == B_FX) {              /* the room holds, until pressed again */
            frozen ^= 1u;
            ev_push(AEV_FREEZE, frozen, 0);
            app_say("ROOM", frozen ? "FROZEN" : "FREE");
        } else if (k == B_SAVE) {
            uint32_t bad = 0;
            if (sq_on) {                     /* (a write to the flash stops the sound for a moment) */
                app_say("STOP", "TO SAVE");
                continue;
            }
            bad |= plat_store_save(OBJ_BANK, bank[0], sizeof bank) != 0;
            bad |= sq_write() != 0;
            if (!bad) {
                dirty = 0;
                app_say("ALL", "SAVED");
            } else {
                app_say("SAVE", "FAILED");
            }
        }
    }
    if ((e = plat_enc(EN_PRESET)) != 0)
        select_patch((uint32_t)((int32_t)cur + e + (int32_t)NPATCH * 8) % NPATCH);
    if ((e = plat_enc(EN_ALGO)) != 0) {
        if (ui.seqv)                         /* the sequencer's view: the track */
            select_track((uint32_t)clamp((int32_t)TRK + e, 0, (int32_t)SQ_TRACKS - 1));
        else if (TRK != SQ_KIT)
            set_byte(R_MODEL, (uint32_t)((int32_t)bank[cur][R_MODEL] + e + (int32_t)RES_MODELS * 8) % RES_MODELS);
    }
    if ((e = plat_enc(EN_SELECT)) != 0) {
        if (ui.seqv && ui.song) {            /* the song's view: the slot */
            ui.scur = sq_song_cur = (uint8_t)clamp((int32_t)ui.scur + e, 0, (int32_t)SQ_SONG - 1);
            ui.rows |= 3u;
            speak_screen(ANN_NOW, 300u);
        } else if (ui.seqv) {                /* the pattern, from the next bar; with GLO held it takes this one along */
            uint32_t to = (uint32_t)clamp((int32_t)sq_next + e, 0, (int32_t)SQ_PATS - 1), from = sq_patn % SQ_PATS, i;
            if (to != from && (btn >> B_GLO & 1u)) {
                sq_pat[to] = sq_pat[from];
                for (i = 0; i < SQ_TRACKS; i++)
                    sq.len[to][i] = sq.len[from][i];
                sq_pdirty |= (uint8_t)(1u << to);
                sq_changed();
                app_say("PATTERN", "COPIED");
            }
            sq_next = (uint8_t)to;
            if (!sq_on)
                sq_patn = (uint8_t)to;
            ui.rows = 0x1Fu;
        } else
            page = (uint8_t)(((int32_t)page + e + (int32_t)NPAGE * 8) % (int32_t)NPAGE);
        ui.redraw = 1;
        speak_screen(ANN_NOW, 300u);
    }
    for (k = 0; k < 4u; k++)
        if ((e = plat_enc((int)(EN_K1 + k))) != 0) {
            uint32_t at = KNOB_AT[page * 4u + k];
            ui.spoke = (uint8_t)(k + 1u);    /* (its new value is said once the loop below has set it) */
            if (ui.seqv && ui.song) {        /* the song's: the slot's pattern and repeats, the song off / round / once, tempo */
                uint8_t *g = &sq.song[ui.scur % SQ_SONG];
                if (k == 0u)
                    *g = (uint8_t)((*g & ~7u) | (uint32_t)clamp((int32_t)(*g & 7u) + e, 0, (int32_t)SQ_PATS));
                else if (k == 1u && (*g & 7u))
                    *g = (uint8_t)((*g & 7u) | (uint32_t)clamp((int32_t)(*g >> 3) + e, 0, 15) << 3);
                else if (k == 2u)
                    sq.song_mode = (uint8_t)clamp((int32_t)sq.song_mode + e, 0, (int32_t)SONG_MODES - 1);
                else if (k == 3u)
                    arp_bpm = (uint8_t)clamp((int32_t)arp_bpm + e, 40, 240);
                if (!(*g & 7u))
                    *g = 0;
                sq_changed();
                ui.rows |= 3u;
                ui.redraw = 1;
                continue;
            }
            if (ui.seqv) {                   /* the sequencer's: the held step's four, or tempo, swing, length, level */
                uint32_t pn = sq_patn % SQ_PATS;
                if (ui.st_key != 255u)
                    step_knob(k, e);
                else if (k == 0u)
                    arp_bpm = (uint8_t)clamp((int32_t)arp_bpm + e, 40, 240);
                else if (k == 1u)
                    sq.swing = (uint8_t)clamp((int32_t)sq.swing + e, 50, 75);
                else if (k == 2u) {
                    sq.len[pn][TRK] = (uint8_t)clamp((int32_t)sq_len(pn, TRK) + e, 1, (int32_t)SQ_STEPS);
                    ui.pg = (uint8_t)clamp(ui.pg, 0, ((int32_t)sq_len(pn, TRK) - 1) / 16);
                    ui.rows = 0x1Fu;
                } else {
                    sq.level[TRK] = (uint8_t)clamp((int32_t)sq.level[TRK] + e * 2, 0, 127);
                    ev_push(AEV_LEVEL, sq.level[TRK], TRK);
                }
                if (ui.st_key == 255u)
                    sq_changed();
                ui.redraw = 1;
                continue;
            }
            if (page == PAGE_ARP) {
                if (k == 0u) {
                    arp_mode = (uint8_t)clamp((int32_t)arp_mode + e, 0, (int32_t)ARP_MODES - 1);
                    if (arp_mode)
                        arp_last = arp_mode;
                } else if (k == 1u) {
                    arp_bpm = (uint8_t)clamp((int32_t)arp_bpm + e, 40, 240);
                    sq_changed();
                } else if (k == 2u)
                    arp_div = (uint8_t)clamp((int32_t)arp_div + e, 0, 5);
                else
                    arp_oct = (uint8_t)clamp((int32_t)arp_oct + e, 1, 3);
                ui.redraw = 1;
            }
            if (at && TRK != SQ_KIT)
                    set_byte(at, (uint32_t)clamp((int32_t)bank[cur][at] + e, 0, at == R_OCT ? 4 : 99));
        }
    if (ui.spoke) {                          /* a knob turned: its name and value, to a screen reader */
        char t[40];
        if (ann_on()) {
            knob_text(ui.spoke - 1u, t);
            if (t[0])
                ann_later(t, ANN_NOW, 200u, now);
        }
        ui.spoke = 0;
    }
    if (midi_pc) {                           /* a program change on channel 1: track 1's sound */
        uint32_t n = midi_pc - 1u;
        midi_pc = 0;
        if (TRK == 0u) {                     /* (MIDI's choice is not the project's: it does not ask for a save) */
            const uint8_t was = sq_sdirty;
            const uint32_t t = ui.auto_t;
            select_patch(n);
            sq_sdirty = was;
            ui.auto_t = t;
        } else {
            sq.patch[0] = (uint8_t)(n % NPATCH);
            ev_push(AEV_PATCH, sq.patch[0], 0);
            ui.rows |= 1u;
        }
    }
    if (keys != ui.keys || btn != ui.btn)
        ui.redraw = 1;
    ui.keys = keys;
    ui.btn = btn;
    {
        /* PLAY lit on the beat's first half while it runs, red while recording; in the sequencer's view the keys show
         * the track's steps (half lit) and where it is (lit) */
        uint32_t lit = keys, mid = 0, i;
        const uint32_t len = sq_len(sq_patn, TRK), at = sq_at(TRK);
        if (ui.seqv && ui.song && !sq_rec) { /* the song's slots: set ones half lit, the chosen one and the playing one lit */
            for (i = 0; i < SQ_SONG; i++)
                if (sq.song[i] & 7u)
                    mid |= 1u << WHITE_K[i];
            lit |= 1u << WHITE_K[ui.scur % SQ_SONG];
            if (sq_on && sq.song_mode && ((sq_tick - 1u) & 3u) < 2u)
                lit |= 1u << WHITE_K[sq_song_at % SQ_SONG];
        } else if (ui.seqv && !sq_rec) {
            for (i = 0; i < 16u && ui.pg * 16u + i < len; i++)
                if (step_has(step_at(ui.pg * 16u + i)))
                    mid |= 1u << WHITE_K[i];
            if (sq_on && at / 16u == ui.pg)
                lit |= 1u << WHITE_K[at % 16u];
            if (TRK == SQ_KIT && key_index(LANE, 11u, ui.lane) < 11u)
                mid |= 1u << BLACK_K[key_index(LANE, 11u, ui.lane)];
        }
        plat_glow(1);
        plat_play_red(sq_rec);
        plat_leds(btn | (dirty || sq_pdirty ? 1u << B_SAVE : 0u) | (frozen ? 1u << B_FX : 0u) | (arp_mode ? 1u << B_ARP : 0u) |
                  (ui.seqv ? 1u << B_SEQ : 0u) | (sq_rec ? 1u << B_REC : 0u) |
                  (sq_on ? ((sq_tick - 1u) & 3u) < 2u : sq_rec) << B_PLAY, lit);
        plat_lights_mid(0, mid & ~lit);
    }
}

void app_input_only(void) { input(); }

/* ------------------------------------------------------------- the plate ---
 * What BLOOM shows: sand on a plate (Chladni's figures). The plate's two patterns are picked by the last note; while it
 * sounds the sand is thrown about (the louder, the wider) and the figure turns from one pattern into the other; as it
 * rings down the sand settles on the lines where the plate is still. A string's plate is stripes, a bowl's and a
 * drum's have rings in them. Drawn from the output's level alone: the audio interrupt is asked for nothing. */
#define PL_W 240
#define PL_H 144
static int16_t pl_x[4][PL_W], pl_y[4][PL_H], pl_cos[256];
static uint16_t pl_ramp[32];
static uint8_t pl_orders[4], pl_model = 255, pl_made;
static float pl_phase, pl_lv;
static uint32_t pl_frame, pl_last;
static const uint8_t PL_RGB[RES_MODELS][3] = {{80, 215, 255}, {255, 176, 40}, {205, 130, 255}, {255, 104, 64}, {120, 240, 150}, {255, 120, 170}};
static const uint8_t PL_PAIR[12][2] = {{1, 2}, {2, 3}, {1, 3}, {3, 4}, {2, 5}, {1, 4}, {3, 5}, {2, 4}, {4, 5}, {1, 5}, {3, 6}, {2, 6}};

static uint16_t model_colour(uint32_t m, uint32_t pct)   /* the model's colour at pct % of full */
{
    return RGB(PL_RGB[m][0] * pct / 100u, PL_RGB[m][1] * pct / 100u, PL_RGB[m][2] * pct / 100u);
}

static void plate_make(uint32_t m, uint32_t note)
{
    uint32_t k, i, o[4];
    const uint8_t *a = PL_PAIR[note % 12u], *b = PL_PAIR[(note + 7u) % 12u];
    uint32_t up = (note / 12u) % 3u;
    o[0] = a[0] + (m == RES_GONG ? 1u : 0u);
    o[1] = a[1] + up;
    o[2] = b[0] + 1u;
    o[3] = b[1] + up + 1u;
    if (m == RES_STRING) {                                /* a string: stripes, a few across at most */
        o[0] = 0u;
        o[2] = 1u;
        o[1] = 3u + note % 5u + up;
        o[3] = o[1] + 2u;
    }
    if (!pl_made) {
        for (i = 0; i < 256u; i++)
            pl_cos[i] = (int16_t)(fm_cosf((float)i * (FM_TWO_PI / 256.0f)) * 16383.0f);
        pl_made = 1;
    }
    if (m != pl_model)
        for (i = 0; i < 32u; i++) {                       /* black, the colour, then white at the lines' middle */
            uint32_t c = i < 22u ? i * 100u / 22u : 100u, wh = i < 22u ? 0u : (i - 21u) * 22u;
            uint32_t r = PL_RGB[m][0] * c / 100u, g = PL_RGB[m][1] * c / 100u, bl = PL_RGB[m][2] * c / 100u;
            pl_ramp[i] = RGB(r + (255u - r) * wh / 255u, g + (255u - g) * wh / 255u, bl + (255u - bl) * wh / 255u);
        }
    for (k = 0; k < 4u; k++) {
        if (o[k] == pl_orders[k] && m == pl_model)
            continue;
        pl_orders[k] = (uint8_t)o[k];
        for (i = 0; i < PL_W; i++)
            pl_x[k][i] = pl_cos[(o[k] * (2u * i + 1u) * 128u / (2u * PL_W)) & 255u];
        for (i = 0; i < PL_H; i++)
            pl_y[k][i] = pl_cos[(o[k] * (2u * i + 1u) * 128u / (2u * PL_H)) & 255u];
    }
    pl_model = (uint8_t)m;
}

#define PL_STRIPS 4u               /* the plate is drawn a strip a pass of the main loop: the keys are read in between */
static uint32_t pl_strip, draws, draws_sec;     /* (draws: strips drawn, counted a second: the load's figures) */
static void draw_plate_strip(uint32_t strip)
{
    uint32_t m = bank[cur][R_MODEL], x, y;
    const uint32_t y0 = strip * (PL_H / PL_STRIPS);
    int32_t q, w, ring, e0, spread, gain;
    draws++;
    if (strip == 0u) {                                    /* a new picture: where the sound is now */
        float lv = fm_minf(1.0f, fx_level() * 2.2f);
        plate_make(m, vis_note);
        pl_lv += (lv > pl_lv ? 0.6f : 0.25f) * (lv - pl_lv);
        pl_phase += 0.05f + 0.5f * pl_lv;
        if (pl_phase > 1000.0f)
            pl_phase -= 1000.0f;
        pl_frame++;
    }
    q = (int32_t)(fm_cosf(pl_phase * 0.31f) * 16383.0f);  /* how the pattern's two halves are mixed: it turns as it sounds */
    w = (int32_t)(fm_minf(1.0f, pl_lv * 1.4f) * (0.5f + 0.5f * fm_cosf(pl_phase * 0.17f)) * 16383.0f);   /* the second figure */
    ring = m == RES_BOWL ? 10500 : m == RES_DRUM ? 13000 : m == RES_KIT ? 8000 : 0;
    e0 = 1500 + (int32_t)(pl_lv * 900.0f);                /* the lines' width; and how far the sand is thrown */
    spread = (int32_t)(pl_lv * pl_lv * 15000.0f);
    gain = 14 + (int32_t)(pl_lv * 18.0f);                 /* at rest the figure is there, dim */
    cv_begin(PL_W, PL_H / PL_STRIPS, C_BLACK);
    for (y = y0; y < y0 + PL_H / PL_STRIPS; y++) {
        const int32_t ya = pl_y[0][y], yb = pl_y[1][y], yc = pl_y[2][y], yd = pl_y[3][y];
        const int32_t dy = (int32_t)y - PL_H / 2;
        uint16_t *row = cv_px + (y - y0) * PL_W;
        for (x = 0; x < PL_W; x++) {
            int32_t sa = (pl_x[0][x] * yb >> 14) + (q * (pl_x[1][x] * ya >> 14) >> 14);
            int32_t sb = (pl_x[2][x] * yd >> 14) - (q * (pl_x[3][x] * yc >> 14) >> 14);
            int32_t s = sa + (w * (sb - sa) >> 14), eps, lit;
            uint32_t h = x * 374761393u + y * 668265263u + pl_frame * 2246822519u;
            if (ring) {
                int32_t dx = (int32_t)x - PL_W / 2;
                int32_t c = pl_cos[(uint32_t)(((dx * dx + dy * dy) * (6 + (int32_t)(pl_orders[1] & 3u)) >> 7) + (int32_t)(pl_phase * 6.0f)) & 255u];
                s = (ring * c >> 14) + ((16383 - ring) * s >> 14);
            }
            h = (h ^ (h >> 13)) * 1274126177u;
            eps = e0 + (int32_t)((uint32_t)spread * (h >> 24) >> 8);
            if (s < 0)
                s = -s;
            if (s >= eps)
                continue;
            lit = (eps - s) * gain / eps;
            if ((h >> 16 & 7u) == 0u)                      /* a grain catches the light */
                lit += 6;
            row[x] = swap16(pl_ramp[lit > 31 ? 31 : lit]);
        }
    }
    cv_blit(0, 30 + y0);
}

/* Every part at once: five strips of sand where the plate is, a part each (the four sounds and the kit), in its
 * sound's colour, its figure its last note's, thrown about by how loud the part is now. A strip a pass of the main
 * loop, as the plate's are; the same arithmetic a pixel, on about as many pixels. */
#define LN_H 28u
#define LN_Y 32u
static float ln_lv[RES_PARTS], ln_phase[RES_PARTS];

static float part_level(uint32_t t)                      /* how loud part t is, 0..1 as the strips show it */
{
    float lv = res_part_level(t);
    if (t == 0u && panel_tape)
        lv = tape_level(2u);
    return fm_minf(1.0f, fm_sqrtf(lv) * 1.15f);          /* (the root: a quiet part still shows) */
}

static void draw_lane(uint32_t l)
{
    draws++;
    static const char *const TAG[RES_PARTS] = {"1", "2", "3", "4", "K"};
    const uint32_t m = l == 0u ? bank[sq.patch[0] % NPATCH][R_MODEL] : res_part_model(l);
    const float in = sq_mute >> l & 1u ? 0.0f : part_level(l);
    uint32_t x, y;
    int32_t q, w, ring, e0, spread, gain;
    float lv;
    plate_make(m, vis_pnote[l]);
    ln_lv[l] += (in > ln_lv[l] ? 0.7f : 0.3f) * (in - ln_lv[l]);
    lv = ln_lv[l];
    ln_phase[l] += 0.05f + 0.5f * lv;
    if (ln_phase[l] > 1000.0f)
        ln_phase[l] -= 1000.0f;
    pl_frame++;
    q = (int32_t)(fm_cosf(ln_phase[l] * 0.31f) * 16383.0f);
    w = (int32_t)(fm_minf(1.0f, lv * 1.4f) * (0.5f + 0.5f * fm_cosf(ln_phase[l] * 0.17f)) * 16383.0f);
    ring = m == RES_BOWL ? 10500 : m == RES_DRUM ? 13000 : m == RES_KIT ? 8000 : 0;
    e0 = 1300 + (int32_t)(lv * 1100.0f);
    spread = (int32_t)(lv * lv * 15000.0f);
    gain = 5 + (int32_t)(lv * 27.0f);                     /* at rest the figure is only just there: what plays stands out */
    cv_begin(PL_W, LN_H - 2u, C_BLACK);
    for (y = 0; y < LN_H - 2u; y++) {
        const uint32_t py = 20u + y * 4u;                 /* the figure's middle hundred lines, a line in four */
        const int32_t ya = pl_y[0][py], yb = pl_y[1][py], yc = pl_y[2][py], yd = pl_y[3][py];
        const int32_t dy = (int32_t)py - PL_H / 2;
        uint16_t *row = cv_px + y * PL_W;
        for (x = 0; x < PL_W; x++) {
            int32_t sa = (pl_x[0][x] * yb >> 14) + (q * (pl_x[1][x] * ya >> 14) >> 14);
            int32_t sb = (pl_x[2][x] * yd >> 14) - (q * (pl_x[3][x] * yc >> 14) >> 14);
            int32_t s = sa + (w * (sb - sa) >> 14), eps, lit;
            uint32_t h = x * 374761393u + (y + l * 31u) * 668265263u + pl_frame * 2246822519u;
            if (ring) {
                int32_t dx = (int32_t)x - PL_W / 2;
                int32_t c = pl_cos[(uint32_t)(((dx * dx + dy * dy) * (6 + (int32_t)(pl_orders[1] & 3u)) >> 7) + (int32_t)(ln_phase[l] * 6.0f)) & 255u];
                s = (ring * c >> 14) + ((16383 - ring) * s >> 14);
            }
            h = (h ^ (h >> 13)) * 1274126177u;
            eps = e0 + (int32_t)((uint32_t)spread * (h >> 24) >> 8);
            if (s < 0)
                s = -s;
            if (s >= eps)
                continue;
            lit = (eps - s) * gain / eps;
            if ((h >> 16 & 7u) == 0u)
                lit += 4;
            row[x] = swap16(pl_ramp[lit > 31 ? 31 : lit]);
        }
    }
    cv_rect(0, 0, 11, 11, C_BLACK);                       /* which part: the chosen one's in white */
    cv_text(3, 1, &FONT_XS, TAG[l], sq_mute >> l & 1u ? C_DIM : l == TRK ? C_WHITE : model_colour(m, 70));
    cv_blit(0, LN_Y + l * LN_H);
}

static int all_now(uint32_t now)                         /* every part shown: asked for, or (AUTO) more than the one plays */
{
    uint32_t t;
    for (t = 0; t < RES_PARTS; t++)
        if (t != TRK && res_part_level(t) > 0.008f)
            ui.multi_t = now ? now : 1u;         /* (0: never) */
    if (ui.view != VIEW_AUTO)
        return ui.view == VIEW_ALL;
    return sq_on || (ui.multi_t && now - ui.multi_t < 4000u);
}

static void draw_plate(void)                             /* all of it at once (a redraw of the whole screen) */
{
    uint32_t s;
    if (ui.all) {
        for (s = 0; s < RES_PARTS; s++)
            draw_lane(s);
        ui.lane_at = 0;
        return;
    }
    for (s = 0; s < PL_STRIPS; s++)
        draw_plate_strip(s);
    pl_strip = 0u;
}

/* ------------------------------------------------------------------- boot ---
 * The name, written in sand on the plate. Grains fall in from everywhere and gather into BLOOM (0.9 s), it stands and
 * glitters (0.8 s), then the plate is struck: the letters are thrown apart and the sand settles into the first
 * patch's own figure (0.9 s), which is the screen the instrument then shows. A key, a note or a knob ends it at once.
 * BOOT_CREDIT, if not empty, is written small under the tagline. */
#ifndef BOOT_TAGLINE
#define BOOT_TAGLINE "STRUCK  BOWED  TAPE"
#endif
#ifndef BOOT_CREDIT
#define BOOT_CREDIT ""
#endif
#define IN_W 128u
#define IN_H 32u
#define IN_A 900u
#define IN_B 1700u
#define IN_END 2600u
static uint8_t in_mask[IN_H][IN_W / 8u];                  /* the name, a bit a pixel, shown at twice the size */
static uint8_t in_on, in_text;
static uint32_t in_t0;

static void intro_begin(void)
{
    static const char *const L[5] = {"B", "L", "O", "O", "M"};
    uint32_t k, x, y;
    int32_t w = 0, pen;
    for (k = 0; k < 5u; k++)
        w += text_w(&FONT_L, L[k]) + (k < 4u ? 5 : 0);    /* letter-spaced */
    cv_begin(IN_W, IN_H, C_BLACK);
    pen = ((int32_t)IN_W - w) / 2;
    for (k = 0; k < 5u; k++)
        pen = cv_text(pen, 0, &FONT_L, L[k], C_WHITE) + 5;
    memset(in_mask, 0, sizeof in_mask);
    for (y = 0; y < IN_H; y++)
        for (x = 0; x < IN_W; x++)
            if (swap16(cv_px[y * IN_W + x]) & 0x0400u)     /* (the upper half of green: inside the letter's edge) */
                in_mask[y][x >> 3] |= (uint8_t)(1u << (x & 7u));
    plate_make(bank[cur][R_MODEL], vis_note);
    lcd_fill(0, 0, 240, 240, C_BLACK);
    in_t0 = plat_ms();
    in_on = 1;
    in_text = 0;
}

static void intro_strip(uint32_t strip, uint32_t t)
{
    const uint32_t y0 = strip * (PL_H / PL_STRIPS);
    uint32_t x, y;
    int32_t jit, cover, pg, spread, r0 = -1, r1 = -1, hold = t >= IN_A && t < IN_B;
    if (t < IN_A) {                                       /* gathering */
        int32_t u = (int32_t)(IN_A - t) * 256 / (int32_t)IN_A;
        jit = u * u * 56 >> 16;
        cover = 60 + (256 - u) * 195 / 256;
        pg = 0;
        spread = 0;
        r0 = (int32_t)t * 150 / (int32_t)IN_A;            /* a ring opens from the middle: the bloom */
    } else if (hold) {
        jit = 0;
        cover = 255;
        pg = 0;
        spread = 0;
    } else {                                              /* struck: thrown, and settling into the figure */
        int32_t u = (int32_t)(t - IN_B) * 256 / (int32_t)(IN_END - IN_B);
        if (u > 256)
            u = 256;
        jit = u * 90 >> 8;
        cover = (256 - u) * (256 - u) * 255 >> 16;
        pg = u * 14 >> 8;
        spread = (256 - u) * (256 - u) * 15000 >> 16;
        r1 = u * 170 >> 8;
    }
    cv_begin(PL_W, PL_H / PL_STRIPS, C_BLACK);
    for (y = y0; y < y0 + PL_H / PL_STRIPS; y++) {
        const int32_t ya = pl_y[0][y], yb = pl_y[1][y];
        const int32_t dy = (int32_t)y - PL_H / 2;
        uint16_t *row = cv_px + (y - y0) * PL_W;
        for (x = 0; x < PL_W; x++) {
            const int32_t dx = (int32_t)x - PL_W / 2, d2 = dx * dx + dy * dy;
            uint32_t h = x * 374761393u + y * 668265263u + (hold ? pl_frame >> 2 : pl_frame) * 2246822519u;
            int32_t lit = 0, lx, ly;
            h = (h ^ (h >> 13)) * 1274126177u;
            if (pg) {                                     /* the figure, as the plate at rest draws it */
                int32_t s = (pl_x[0][x] * yb >> 14) + (pl_x[1][x] * ya >> 14);
                const int32_t eps = 1500 + (int32_t)((uint32_t)spread * (h >> 24) >> 8);
                if (s < 0)
                    s = -s;
                if (s < eps)
                    lit = (eps - s) * pg / eps + ((h >> 16 & 7u) == 0u ? 6 * pg / 14 : 0);
            }
            lx = ((dx + (int32_t)(h >> 4 & 1u)) >> 1) + (int32_t)IN_W / 2 + (((int32_t)(h >> 8 & 255u) - 128) * jit >> 7);
            ly = ((dy + (int32_t)(h >> 5 & 1u)) >> 1) + (int32_t)IN_H / 2 + (((int32_t)(h >> 16 & 255u) - 128) * jit >> 7);
            if (lx >= 0 && lx < (int32_t)IN_W && ly >= 0 && ly < (int32_t)IN_H && (in_mask[ly][lx >> 3] >> (lx & 7) & 1u)
                && (int32_t)(h & 255u) < cover) {
                int32_t g = 20 + (int32_t)(h >> 20 & 7u) + (hold && (h >> 27) == 0u ? 11 : 0);   /* a grain catches the light */
                if (!hold)
                    g = g * (cover + 80) / 335;
                if (g > lit)
                    lit = g;
            }
            if (r0 >= 0 && d2 >= r0 * r0 && d2 < (r0 + 3) * (r0 + 3) && (h >> 30) != 0u)
                lit += 9 - r0 / 20;
            if (r1 >= 0 && d2 >= r1 * r1 && d2 < (r1 + 4) * (r1 + 4) && (h >> 31) != 0u)
                lit += 12 - r1 / 16;
            if (lit <= 0)
                continue;
            row[x] = swap16(pl_ramp[lit > 31 ? 31 : lit]);
        }
    }
    cv_blit(0, 30 + y0);
}

static int intro_step(uint32_t now)                      /* 1 while the boot picture has the screen */
{
    uint32_t t = now - in_t0, s;
    if (!in_on)
        return 0;
    if (t >= IN_END || voices_now || ui.msg_until || ui.keys || ui.btn) {
        in_on = 0;
        ui.redraw = 1;
        return 0;
    }
    pl_frame++;
    for (s = 0; s < PL_STRIPS; s++)
        intro_strip(s, t);
    if (!in_text && t >= IN_A) {                          /* under the name, once it stands */
        const uint8_t m = bank[cur][R_MODEL];
        in_text = 1;
        cv_begin(240, 66, C_BLACK);
        cv_text((240 - text_w(&FONT_XS, BOOT_TAGLINE)) / 2, 4, &FONT_XS, BOOT_TAGLINE, model_colour(m, 70));
        if (BOOT_CREDIT[0])
            cv_text((240 - text_w(&FONT_XS, BOOT_CREDIT)) / 2, 24, &FONT_XS, BOOT_CREDIT, C_GRAY);
        cv_blit(0, 174);
    }
    return 1;
}

#ifdef APP_SPLASH
void app_splash(void)                                    /* before anything is up: dark, and the name follows (intro_begin) */
{
    lcd_fill(0, 0, 240, 240, 0);
}
#endif

/* ---- the sequencer's view: a row a track, sixteen steps across; under each row, where the track is ---- */
#define SQ_ROW_Y 34
#define SQ_ROW_H 28
#define SQ_CELL_X 28
#define SQ_CELL_W 13
#define C_REC RGB(255, 70, 50)

static void note_text(uint32_t note, char *b)            /* C4 is MIDI 60 */
{
    static const char *const N[12] = {"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"};
    b[0] = 0;
    text_cat(b, N[note % 12u]);
    int_text((int32_t)(note / 12u) - 1, b + (N[note % 12u][1] ? 2 : 1));
}

static void draw_row(uint32_t t)
{
    const uint32_t p = sq_patn % SQ_PATS, len = sq_len(p, t), sel = t == TRK, kit = t == SQ_KIT;
    const uint32_t m = kit ? RES_KIT : bank[sq.patch[t]][R_MODEL], muted = sq_mute >> t & 1u;
    const uint16_t col = muted ? C_DIM : model_colour(m, sel ? 100 : 40), soft = model_colour(m, sel ? 45 : 22);
    static const char *const TAG[SQ_TRACKS] = {"1", "2", "3", "4", "K"};
    uint32_t i, k;
    cv_begin(240, SQ_ROW_H, C_BLACK);
    if (sel)
        cv_rect(0, 3, 3, 18, col);
    cv_text(9, 5, &FONT_B, TAG[t], muted ? C_DIM : sel ? C_WHITE : C_GRAY);
    for (i = 0; i < 16u && ui.pg * 16u + i < len; i++) {
        const sq_step_t *s = &sq_pat[p].st[t][ui.pg * 16u + i];
        const int32_t x = SQ_CELL_X + (int32_t)i * SQ_CELL_W;
        uint32_t any = 0, mine = 0;
        for (k = 0; k < SQ_NOTES; k++)
            if (s->vel[k]) {
                any = 1;
                mine |= !kit || !sel || s->note[k] % 12u == ui.lane;
            }
        cv_rect(x, 3, SQ_CELL_W - 2, 18, mine ? col : (i & 4u) ? C_LINE : C_DIM);
        if (any && !mine)                                /* the kit's other drums there */
            cv_rect(x, 16, SQ_CELL_W - 2, 5, soft);
        if (mine && s->miss)                             /* a step that may stay silent: a notch */
            cv_rect(x + SQ_CELL_W - 6, 3, 4, 4, C_BLACK);
    }
    if (!kit)                                            /* a note longer than its step: a line as far as it lasts */
        for (i = 0; i < 16u && ui.pg * 16u + i < len; i++) {
            const sq_step_t *s = &sq_pat[p].st[t][ui.pg * 16u + i];
            if ((s->vel[0] || s->vel[1] || s->vel[2] || s->vel[3]) && s->len > 4u) {
                int32_t w = ((int32_t)s->len - 4) * SQ_CELL_W / 4, room = (16 - (int32_t)i - 1) * SQ_CELL_W;
                cv_rect(SQ_CELL_X + (int32_t)i * SQ_CELL_W + SQ_CELL_W - 2, 10, w < room ? w : room, 3, soft);
            }
        }
    {                                                    /* where the track is (draw_marks moves it from here) */
        const uint32_t at = sq_at(t);
        ui.mark[t] = (int8_t)(sq_on && at / 16u == ui.pg ? (int32_t)(at % 16u) : -1);
        if (ui.mark[t] >= 0)
            cv_rect(SQ_CELL_X + ui.mark[t] * SQ_CELL_W, 23, SQ_CELL_W - 2, 3, C_WHITE);
    }
    cv_blit(0, (uint32_t)(SQ_ROW_Y + (int32_t)t * SQ_ROW_H));
}

static void draw_marks(void)                             /* each track's place, under its row (small fills: no canvas) */
{
    uint32_t t;
    for (t = 0; t < SQ_TRACKS; t++) {
        const uint32_t at = sq_at(t);
        const int32_t to = sq_on && at / 16u == ui.pg ? (int32_t)(at % 16u) : -1;
        const uint32_t y = (uint32_t)(SQ_ROW_Y + (int32_t)t * SQ_ROW_H + 23);
        if (to == ui.mark[t])
            continue;
        if (ui.mark[t] >= 0)
            lcd_fill((uint32_t)(SQ_CELL_X + ui.mark[t] * SQ_CELL_W), y, SQ_CELL_W - 2, 3, C_BLACK);
        if (to >= 0)
            lcd_fill((uint32_t)(SQ_CELL_X + to * SQ_CELL_W), y, SQ_CELL_W - 2, 3, C_WHITE);
        ui.mark[t] = (int8_t)to;
    }
}

static void draw_song_row(uint32_t r)                    /* eight of the song's sixteen slots: the pattern, and how many times */
{
    uint32_t i;
    cv_begin(240, 66, C_BLACK);
    for (i = 0; i < 8u; i++) {
        const uint32_t slot = r * 8u + i, e = sq.song[slot], on = e & 7u, plays = sq_on && sq.song_mode && sq_song_at == slot;
        const int32_t x = 9 + (int32_t)i * 28;
        char t[6];
        int_text((int32_t)slot + 1, t);
        if (slot == ui.scur)                             /* the slot chosen: a white frame */
            cv_rect(x - 2, 4, 28, 58, C_WHITE);
        cv_rect(x, 6, 24, 54, on ? model_colour(on - 1u, plays ? 100 : 50) : C_LINE);
        cv_text(x + 3, 8, &FONT_XS, t, on ? C_BLACK : C_GRAY);
        if (on) {
            t[0] = (char)('A' + on - 1u);
            t[1] = 0;
            cv_text(x + 8, 24, &FONT_B, t, C_BLACK);
            t[0] = 'x';
            int_text((int32_t)(e >> 3) + 1, t + 1);
            cv_text(x + 4, 42, &FONT_XS, t, C_BLACK);
        }
    }
    cv_blit(0, 36u + r * 66u);
}

static void draw_song_knobs(uint16_t hi, uint16_t mid)   /* the bottom band in the song's view */
{
    static const char *const NAME[4] = {"PATTERN", "REPEATS", "SONG", "TEMPO"};
    static const char *const MODE[SONG_MODES] = {"OFF", "ROUND", "ONCE"};
    const uint32_t e = sq.song[ui.scur % SQ_SONG], on = e & 7u;
    char t[24], n[8];
    uint32_t k;
    cv_begin(240, 66, C_BLACK);
    for (k = 0; k < 4u; k++) {
        const int32_t x = 6 + (int32_t)k * 59;
        int32_t bar = 0;
        t[0] = 0;
        if (k == 0u) {
            t[0] = on ? (char)('A' + on - 1u) : '-';
            t[1] = 0;
            bar = (int32_t)on * 12;
        } else if (k == 1u) {
            if (on)
                int_text((int32_t)(e >> 3) + 1, t);
            else
                text_cat(t, "-");
            bar = on ? ((int32_t)(e >> 3) + 1) * 3 : 0;
        } else if (k == 2u) {
            text_cat(t, MODE[sq.song_mode % SONG_MODES]);
            bar = (int32_t)sq.song_mode * 24;
        } else {
            int_text(arp_bpm, t);
            bar = ((int32_t)arp_bpm - 40) * 48 / 200;
        }
        cv_text(x, 6, &FONT_XS, NAME[k], C_GRAY);
        cv_text(x, 20, &FONT_B, t, C_WHITE);
        cv_rect(x, 42, 48, 3, C_LINE);
        cv_rect(x, 42, bar, 3, hi);
    }
    t[0] = 0;                                            /* the slot chosen, and how long the song is */
    text_cat(t, "SLOT ");
    int_text((int32_t)ui.scur + 1, n);
    text_cat(t, n);
    text_cat(t, "   ");
    int_text((int32_t)song_bars(), n);
    text_cat(t, n);
    text_cat(t, " BARS");
    cv_text(6, 51, &FONT_XS, t, mid);
    cv_blit(0, 174);
}

static void draw_seq_knobs(uint16_t hi, uint16_t mid)    /* the bottom band in the sequencer's view */
{
    static const char *const NAME[2][4] = {{"TEMPO", "SWING", "LENGTH", "LEVEL"}, {"NOTE", "VELOCITY", "LENGTH", "CHANCE"}};
    const uint32_t held = ui.st_key != 255u, pn = sq_patn % SQ_PATS, len = sq_len(pn, TRK);
    const sq_step_t *s = step_at(ui.st_idx);
    char t[24];
    uint32_t k, i, at = 0;
    for (i = 0; i < SQ_NOTES; i++)                       /* the held step's note: the kit's chosen drum, else its lowest */
        if (s->vel[i] && (TRK == SQ_KIT ? s->note[i] % 12u == ui.lane : !s->vel[at] || s->note[i] < s->note[at]))
            at = i;
    cv_begin(240, 66, C_BLACK);
    for (k = 0; k < 4u; k++) {
        int32_t x = 6 + (int32_t)k * 59, bar;
        const felucca_font_t *f = &FONT_B;
        if (!held) {
            const uint32_t v[4] = {arp_bpm, sq.swing, len, sq.level[TRK]};
            int_text((int32_t)v[k], t);
            bar = k == 0u ? ((int32_t)arp_bpm - 40) * 48 / 200 : k == 1u ? ((int32_t)sq.swing - 50) * 48 / 25 : k == 2u ? (int32_t)len * 48 / 64 : (int32_t)sq.level[TRK] * 48 / 127;
        } else if (k == 0u) {
            if (TRK == SQ_KIT) {
                t[0] = 0;
                text_cat(t, DRUM_NAME[ui.lane % 12u]);
                f = &FONT_XS;
            } else
                note_text(s->note[at], t);
            bar = TRK == SQ_KIT ? 0 : (int32_t)s->note[at] * 48 / 127;
        } else if (k == 1u) {
            int_text(s->vel[at], t);
            bar = (int32_t)s->vel[at] * 48 / 127;
        } else if (k == 2u) {                            /* in steps, to a quarter */
            static const char *const Q[4] = {"", ".25", ".5", ".75"};
            int_text(s->len / 4u, t);
            text_cat(t, Q[s->len & 3u]);
            bar = s->len > 64u ? 48 : (int32_t)s->len * 48 / 64;
        } else {
            int_text(100 - (int32_t)s->miss, t);
            bar = (100 - (int32_t)s->miss) * 48 / 100;
        }
        cv_text(x, 6, &FONT_XS, NAME[held][k], C_GRAY);
        cv_text(x, f == &FONT_XS ? 24 : 20, f, t, C_WHITE);
        cv_rect(x, 42, 48, 3, C_LINE);
        cv_rect(x, 42, bar, 3, hi);
    }
    t[0] = 0;                                            /* what the keys are: steps (which ones), or the keyboard */
    if (sq_rec)
        text_cat(t, "REC  KEYS PLAY");
    else {
        char n[8];
        text_cat(t, held ? "STEP " : TRK == SQ_KIT ? DRUM_NAME[ui.lane % 12u] : "STEPS");
        text_cat(t, " ");
        int_text(held ? (int32_t)ui.st_idx + 1 : (int32_t)ui.pg * 16 + 1, n);
        text_cat(t, n);
        if (!held) {
            text_cat(t, "-");
            int_text((int32_t)(ui.pg * 16u + 16u < len ? ui.pg * 16u + 16u : len), n);
            text_cat(t, n);
        }
    }
    cv_text(6, 51, &FONT_XS, t, sq_rec ? C_REC : mid);
    int_text((int32_t)voices_now, t);
    text_cat(t, "V  ");
    {
        char c2[8];
        int_text((int32_t)plat_cpu_pct(), c2);
        text_cat(t, c2);
        text_cat(t, "%");
    }
    cv_text(234 - text_w(&FONT_XS, t), 51, &FONT_XS, t, C_DIM);
    cv_blit(0, 174);
}

static void draw(void)
{
    const uint8_t *p = cur_patch();
    char t[24];
    uint32_t k, now = plat_ms(), m = p[R_MODEL];
    const uint16_t hi = model_colour(m, 100), mid = model_colour(m, 45);
    cv_begin(240, 30, C_BLACK);
    if (now < ui.msg_until) {
        int32_t x = cv_text(8, 5, &FONT_B, ui.msg[0], C_WHITE);
        cv_text(x + 8, 5, &FONT_B, ui.msg[1], hi);
    } else if (ui.seqv) {                                /* the track and its sound; the pattern and the tempo */
        static const char *const TRACK[SQ_TRACKS] = {"T1", "T2", "T3", "T4", "KIT"};
        char nm[11];
        int32_t x = cv_text(8, 5, &FONT_B, ui.song ? "SONG" : TRACK[TRK], hi);
        for (k = 0; k < 10u; k++)
            nm[k] = (char)p[RES_NAME + k];
        nm[10] = 0;
        if (ui.song) {                                   /* the slot that plays, of how many bars */
            nm[0] = 0;
            if (sq_on && sq.song_mode) {
                text_cat(nm, "SLOT ");
                int_text((int32_t)sq_song_at + 1, nm + 5);
            } else
                text_cat(nm, sq.song_mode ? "READY" : "OFF");
            cv_text(x + 8, 5, &FONT_B, nm, C_WHITE);
        } else if (TRK != SQ_KIT)
            cv_text(x + 8, 5, &FONT_B, nm, C_WHITE);
        t[0] = (char)('1' + sq_proj);                    /* the project and the pattern: 1A */
        t[1] = (char)('A' + sq_patn % SQ_PATS);
        t[2] = 0;
        if (sq_next != sq_patn) {                        /* the one that comes on the bar */
            char q[3] = {'>', (char)('A' + sq_next % SQ_PATS), 0};
            text_cat(t, q);
        }
        text_cat(t, "  ");
        int_text(arp_bpm, t + (sq_next != sq_patn ? 6 : 4));
        cv_text(232 - text_w(&FONT_XS, t), 9, &FONT_XS, t, sq_rec ? C_REC : sq_on ? C_WHITE : C_GRAY);
    } else {
        char nm[11];
        int32_t x;
        int_text((int32_t)cur + 1, t);
        x = cv_text(8, 5, &FONT_B, t, hi);
        for (k = 0; k < 10u; k++)
            nm[k] = (char)p[RES_NAME + k];
        nm[10] = 0;
        cv_text(x + 8, 5, &FONT_B, nm, C_WHITE);
        cv_text(232 - text_w(&FONT_XS, MODEL_NAME[m]), 9, &FONT_XS, MODEL_NAME[m], hi);
    }
    cv_blit(0, 0);
    if (ui.seqv) {
        if (ui.rows & 0x20u) {                           /* (just come to this view: what was there cleared) */
            lcd_fill(0, 30, 240, 144, C_BLACK);
            ui.rows = 0x1Fu;
        }
        if (ui.song)
            draw_song_knobs(hi, mid);
        else
            draw_seq_knobs(hi, mid);
        return;
    }
    draw_plate();
    /* the page's four values: name, number, and a bar; the pages as four marks */
    cv_begin(240, 66, C_BLACK);
    for (k = 0; k < 4u; k++) {
        int32_t x = 6 + (int32_t)k * 59;
        uint32_t q = page * 4u + k;
        const char *kn;
        if (page == PAGE_ARP) {                           /* the arpeggiator's four */
            const uint32_t av[4] = {arp_mode, arp_bpm, arp_div, arp_oct};
            cv_text(x, 6, &FONT_XS, ARP_KNOB[k], C_GRAY);
            int_text((int32_t)av[k], t);
            cv_text(x, 20, k == 0u ? &FONT_XS : &FONT_B, k == 0u ? ARP_MODE[arp_mode % ARP_MODES] : k == 2u ? ARP_STEP[arp_div % 6u] : t, C_WHITE);
            cv_rect(x, 42, 48, 3, C_LINE);
            cv_rect(x, 42, k == 0u ? (arp_mode ? 48 : 0) : k == 1u ? ((int32_t)arp_bpm - 40) * 48 / 200 : k == 2u ? (int32_t)arp_div * 48 / 5 : (int32_t)arp_oct * 16, 3, hi);
            continue;
        }
        kn = q < 8u ? KNOB_NAME[m][q] : FX_NAME[q - 8u];
        if (!KNOB_AT[q] || kn[0] == '-')              /* (a kit has no values of its own) */
            continue;
        cv_text(x, 6, &FONT_XS, kn, C_GRAY);
        int_text((int32_t)p[KNOB_AT[q]], t);
        cv_text(x, 20, &FONT_B, m == RES_TAPE && q == 0u ? tape_reel_name(p[R_DECAY] % tape_reels()) : t, C_WHITE);
        if (m == RES_TAPE && q == 0u)                     /* (the reel's name is as wide as it likes: no bar under it) */
            continue;
        cv_rect(x, 42, 48, 3, C_LINE);
        cv_rect(x, 42, (int32_t)p[KNOB_AT[q]] * 48 / (KNOB_AT[q] == R_OCT ? 4 : 99), 3, hi);
    }
    for (k = 0; k < NPAGE; k++)
        cv_rect(6 + (int32_t)k * 9, 56, 6, 3, k == page ? hi : C_DIM);
    cv_text(58, 51, &FONT_XS, PAGE_NAME[page], mid);
    if (dirty)
        cv_text(128, 51, &FONT_XS, "EDITED", hi);
    int_text((int32_t)voices_now, t);
    text_cat(t, "V  ");
    {
        char c2[8];
        int_text((int32_t)plat_cpu_pct(), c2);
        text_cat(t, c2);
        text_cat(t, "%");
    }
    cv_text(234 - text_w(&FONT_XS, t), 51, &FONT_XS, t, C_DIM);
    cv_blit(0, 174);
}

void app_ui_init(void)
{
    uint32_t k;
    touch_on(1);
    for (k = 0; k < sizeof ui; k++)
        ((uint8_t *)&ui)[k] = 0;
    for (k = 0; k < NKEYS; k++)
        ui.knote[k] = 255u;
    ui.st_key = 255u;
    ui.redraw = 1;
    intro_begin();
}

void app_frame(void)
{
    static uint32_t last_tick, last_voices, draws_t0;
    uint32_t now = plat_ms();
    input();
    if (stats_req) {                         /* the load, for a script: F0 7D 42 4C, CPU %, overruns, voices, strips drawn a second, F7 */
        uint8_t f[9] = {0xF0, 0x7D, 0x42, 0x4C, 0, 0, 0, 0, 0xF7};
        stats_req = 0;
        f[4] = (uint8_t)(plat_cpu_pct() & 0x7Fu);
        f[5] = (uint8_t)(plat_xruns() & 0x7Fu);
        f[6] = (uint8_t)(voices_now & 0x7Fu);
        f[7] = (uint8_t)(draws_sec > 127u ? 127u : draws_sec);   /* strips of the plate drawn in the last second */
        plat_sysex_send(f, sizeof f);
    }
    /* the project saves itself: stopped, no key down, silent, three seconds after the last change (the sounds wait for SAVE) */
    /* (a write to the flash stops the sound for some milliseconds: never under a note, MIDI's or a tail's either) */
    if (sq_on || ui.keys || fx_level() > 0.01f)       /* (40 dB down: a tail that far gone hides the gap) */
        ui.auto_t = now;
    else if ((sq_pdirty || sq_sdirty) && now - ui.auto_t >= 3000u) {
        if (sq_write())
            ui.auto_t = now;                 /* (it failed: again in three seconds) */
        ui.redraw = 1;
    }
    if (now - draws_t0 >= 1000u) {
        draws_t0 = now;
        draws_sec = draws;
        draws = 0;
    }
    if (ann_where())                         /* a screen reader has just started listening, or asks: the whole screen */
        speak_screen(ANN_NOW, 0u);
    ann_tick(now);
    if (intro_step(now))
        return;
    if (ui.msg_until && now >= ui.msg_until) {
        ui.msg_until = 0;
        ui.redraw = 1;
    }
    if (now - last_tick >= 500u || voices_now != last_voices) {
        last_tick = now;
        last_voices = voices_now;
        ui.redraw = 1;
    }
    if (ui.seqv) {                           /* the sequencer's view: the bands, then a row a pass, then the playheads */
        if (sq_touch) {                      /* (written by the audio side as it records) */
            ui.rows |= sq_touch;
            sq_touch = 0;
        }
        if (ui.song && (sq_song_at != ui.song_seen || sq_on != ui.on_seen)) {   /* the song moved on: its slots again */
            ui.song_seen = sq_song_at;
            ui.on_seen = sq_on;
            ui.rows |= 3u;
            ui.redraw = 1;
        }
        if (ui.redraw) {
            ui.redraw = 0;
            draw();
        } else if (ui.rows & 0x1Fu) {
            uint32_t t;
            for (t = 0; !(ui.rows >> t & 1u); t++)
                ;
            ui.rows &= (uint8_t)~(1u << t);
            if (!ui.song)
                draw_row(t);
            else if (t < 2u)
                draw_song_row(t);
        } else if (ui.song) {
            ;
        } else if (sq_tick != ui.mark_tick || !sq_on) {
            ui.mark_tick = sq_tick;
            draw_marks();
        }
        return;
    }
    if ((uint8_t)all_now(now) != ui.all) {   /* the plate, or a strip a part: what was there cleared */
        ui.all ^= 1u;
        lcd_fill(0, 30, 240, 144, C_BLACK);
        pl_strip = 0u;
        ui.redraw = 1;
    }
    if (ui.redraw) {
        ui.redraw = 0;
        draw();
        pl_last = ui.lane_t = now;
    } else if (ui.all) {
        if (ui.lane_at || now - ui.lane_t >= 60u) {
            if (ui.lane_at == 0u)
                ui.lane_t = now;
            draw_lane(ui.lane_at);
            ui.lane_at = (uint8_t)((ui.lane_at + 1u) % RES_PARTS);
        }
    } else if (pl_strip || ((fx_level() > 0.004f || pl_lv > 0.02f) && now - pl_last >= 60u)) {   /* sounding: the sand moves */
        if (pl_strip == 0u)
            pl_last = now;
        draw_plate_strip(pl_strip);
        pl_strip = (pl_strip + 1u) % PL_STRIPS;
    }
}

#ifdef PLAT_HOST
int app_expect(const char *what, int *got)
{
    if (!strcmp(what, "patch"))
        *got = cur + 1;
    else if (!strcmp(what, "model"))
        *got = bank[cur][R_MODEL];
    else if (!strcmp(what, "page"))
        *got = page;
    else if (!strcmp(what, "voices"))
        *got = (int)voices_now;
    else if (!strcmp(what, "decay"))
        *got = bank[cur][R_DECAY];
    else if (!strcmp(what, "dirty"))
        *got = dirty;
    else if (!strcmp(what, "arp"))
        *got = arp_mode;
    else if (!strcmp(what, "track"))
        *got = (int)TRK + 1;
    else if (!strcmp(what, "playing"))
        *got = sq_on;
    else if (!strcmp(what, "rec"))
        *got = sq_rec;
    else if (!strcmp(what, "seq"))
        *got = ui.seqv;
    else if (!strcmp(what, "pattern"))
        *got = sq_patn + 1;
    else if (!strcmp(what, "tempo"))
        *got = arp_bpm;
    else if (!strcmp(what, "length"))
        *got = (int)sq_len(sq_patn, TRK);
    else if (!strcmp(what, "steps")) {       /* the chosen track's steps with a note */
        uint32_t i, k;
        for (*got = 0, i = 0; i < SQ_STEPS; i++)
            for (k = 0; k < SQ_NOTES; k++)
                if (sq_pat[sq_patn].st[TRK][i].vel[k]) {
                    *got += 1;
                    break;
                }
    } else if (!strcmp(what, "notes")) {     /* its notes in all */
        uint32_t i, k;
        for (*got = 0, i = 0; i < SQ_STEPS; i++)
            for (k = 0; k < SQ_NOTES; k++)
                *got += sq_pat[sq_patn].st[TRK][i].vel[k] != 0u;
    } else if (!strcmp(what, "muted"))
        *got = sq_mute;
    else if (!strcmp(what, "song"))          /* the slot that plays */
        *got = sq_song_at + 1;
    else if (!strcmp(what, "songmode"))
        *got = sq.song_mode;
    else if (!strcmp(what, "bars"))
        *got = (int)song_bars();
    else if (!strcmp(what, "view"))          /* 0 the sound, 1 the steps, 2 the song */
        *got = ui.seqv ? 1 + ui.song : 0;
    else if (!strcmp(what, "oldsave"))       /* (a test's: the open project's settings written as the first build did, 33 bytes) */
        *got = plat_store_save(proj_obj(sq_proj, 0u), &sq, 33u);
    else if (!strcmp(what, "viewmode"))      /* 0 as it suits, 1 every part, 2 the one sound */
        *got = ui.view;
    else if (!strcmp(what, "allparts"))      /* 1: the plate shows a strip a part */
        *got = ui.all;
    else if (!strncmp(what, "level", 5) && what[5] >= '1' && what[5] <= '5')   /* part 1..5's, in thousandths */
        *got = (int)(part_level((uint32_t)(what[5] - '1')) * 1000.0f);
    else if (!strcmp(what, "project"))
        *got = sq_proj + 1;
    else if (!strcmp(what, "unsaved"))
        *got = (sq_pdirty || sq_sdirty) ? 1 : 0;
    else if (!strcmp(what, "tick"))
        *got = (int)sq_tick;
    else
        return 0;
    return 1;
}
#endif
