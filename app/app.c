/* SPDX-License-Identifier: MPL-2.0 */
/* BLOOM: the app around dsp/res.c. 32 patches, played from the keys (velocity, and pressure on the bow) and MIDI.
 *
 *   PRESET    the patch                 ALGORITHM the model (string, gong, bowl)
 *   K1..K4    the page's four values    EDIT      the other page
 *   SAVE      the bank to flash         OCT- OCT+ the keys' octave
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
enum { AEV_ON, AEV_OFF, AEV_PATCH, AEV_BYTE, AEV_ALLOFF, AEV_PRESS, AEV_FREEZE };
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

static void play_on(uint32_t note, uint32_t vel)
{
    if (panel_tape)                                      /* the keys from F: the reel's slices (the octave: the next sixteen) */
        tape_note_on(2u, note, vel);
    else
        res_note_on(note, vel);
    vis_note = (uint8_t)note;
}

static void play_off(uint32_t note)
{
    tape_note_off(2u, note);
    res_note_off(note);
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
        /* channels 1..4: parts 0..3 (1 is the panel's patch); channel 10: the kit; the others: the panel's */
        uint32_t prt = ch == 9u ? RES_KITPART : ch < 4u ? ch : 0u;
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
        else if (e.type == AEV_PATCH) {
            res_patch(bank[e.a % NPATCH]);
            fx_from(bank[e.a % NPATCH]);
            panel_tape = bank[e.a % NPATCH][R_MODEL] == RES_TAPE;
        } else if (e.type == AEV_BYTE) {
            res_patch_byte(e.b, e.a);
            fx_from(bank[cur]);
            panel_tape = bank[cur][R_MODEL] == RES_TAPE;
        } else if (e.type == AEV_FREEZE)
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
    arp_run(n > APP_BLOCK ? APP_BLOCK : n);
    if (n > APP_BLOCK)
        n = APP_BLOCK;
    res_begin();
    job_n = n;
    {
        int on2 = two_cores && plat_cpu2_on() && plat_cpu2_run(half_job, 0);
        res_render_half(&mix, n, 0u);
        if (!on2 || plat_cpu2_wait() != 0)
            half_job(0);
    }
    res_finish(&mix, &mix2, n);
    tape_render(&mix, n);
    fx_render(mix.a, mix.b, mix.d, mix.c, mix.e, outl, outr, n);
    fx_out(outl, outr, mix.x, mix.y, lr, n, gain);
    voices_now = res_active() + tape_active();
}

void app_panic(void) { res_all_off(); }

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

void app_init(void)
{
    uint32_t n;
    cur = dirty = page = 0;
    octave = 0;
    res_init(pool);
    tape_init();
    fx_init(room, echo, cho);
    frozen = 0;
    if (plat_store_load(OBJ_BANK, bank[0], sizeof bank) != (int)sizeof bank)
        factory_bank();
    for (n = 0; n < NPATCH; n++)
        res_sanitize(bank[n]);
    res_patch(bank[0]);
    fx_from(bank[0]);
    panel_tape = bank[0][R_MODEL] == RES_TAPE;
    two_cores = plat_cpu2_set(1) == 0;
}

/* --------------------------------------------------------------------- UI --- */
static struct {
    char msg[2][24];
    uint32_t msg_until;
    uint32_t keys, btn;
    uint8_t press[NKEYS];
    uint8_t redraw;
} ui;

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
}

static void select_patch(uint32_t n)
{
    cur = (uint8_t)(n % NPATCH);
    if (ui.keys == 0u)
        held_oct = bank[cur][R_OCT];
    ev_push(AEV_PATCH, cur, 0);
    ui.redraw = 1;
}

static void set_byte(uint32_t at, uint32_t v)
{
    if (bank[cur][at] == v)
        return;
    bank[cur][at] = (uint8_t)v;
    ev_push(AEV_BYTE, v, at);
    dirty = 1;
    ui.redraw = 1;
}

static void octave_step(int32_t d)
{
    int32_t o = clamp(octave + d, -3, 2);
    char t[4];
    if (o == octave)
        return;
    ev_push(AEV_ALLOFF, 0, 0);
    octave = (int8_t)o;
    t[0] = o < 0 ? '-' : '+';
    t[1] = (char)('0' + (o < 0 ? -o : o));
    t[2] = 0;
    app_say("OCTAVE", t);
}

static void input(void)
{
    uint32_t keys, btn = plat_buttons(), k;
    int32_t e;
    touch_poll();
    keys = touch_keys();
    if (keys == 0u && ui.keys == 0u)
        held_oct = bank[cur][R_OCT];
    for (k = 0; k < NKEYS; k++) {            /* key 0 is F3 (MIDI 53) */
        uint32_t bit = 1u << k;
        int32_t note = clamp(53 + (int32_t)k + 12 * (octave + (int32_t)held_oct - 2), 0, 127);
        if ((keys & bit) && !(ui.keys & bit)) {
            uint32_t v = touch_vel(k);
            ev_push(AEV_ON, (uint32_t)note, v ? v : 100u);
            plat_midi_send(0x09u | 0x90u << 8 | (uint32_t)note << 16 | (v ? v : 100u) << 24, TO_USB);
            ui.press[k] = 0;
        } else if (!(keys & bit) && (ui.keys & bit)) {
            ev_push(AEV_OFF, (uint32_t)note, 0);
            plat_midi_send(0x08u | 0x80u << 8 | (uint32_t)note << 16, TO_USB);
        } else if (keys & bit) {             /* held: the lean on it, to the bow */
            int32_t pr = touch_pressure(k);
            if (pr - (int32_t)ui.press[k] >= 3 || (int32_t)ui.press[k] - pr >= 3) {
                ui.press[k] = (uint8_t)pr;
                ev_push(AEV_PRESS, (uint32_t)note, (uint32_t)pr);
            }
        }
    }
    for (k = 0; k < NB; k++) {
        uint32_t bit = 1u << k;
        if (!(btn & bit) || (ui.btn & bit))
            continue;
        if (k == B_OCTDN)
            octave_step(-1);
        else if (k == B_OCTUP)
            octave_step(1);
        else if (k == B_EDIT) {
            page = (uint8_t)((page + 1u) % NPAGE);
            ui.redraw = 1;
        } else if (k == B_ARP) {             /* the arpeggiator on, as it last was, and off */
            if (arp_mode) {
                arp_last = arp_mode;
                arp_mode = ARP_OFF;
            } else
                arp_mode = arp_last;
            app_say("ARP", ARP_MODE[arp_mode]);
        } else if (k == B_REC) {             /* the room holds, until pressed again */
            frozen ^= 1u;
            ev_push(AEV_FREEZE, frozen, 0);
            app_say("ROOM", frozen ? "FROZEN" : "FREE");
        } else if (k == B_SAVE) {
            if (plat_store_save(OBJ_BANK, bank[0], sizeof bank) == 0) {
                dirty = 0;
                app_say("BANK", "SAVED");
            } else {
                app_say("SAVE", "FAILED");
            }
        }
    }
    if ((e = plat_enc(EN_PRESET)) != 0)
        select_patch((uint32_t)((int32_t)cur + e + (int32_t)NPATCH * 8) % NPATCH);
    if ((e = plat_enc(EN_ALGO)) != 0)
        set_byte(R_MODEL, (uint32_t)((int32_t)bank[cur][R_MODEL] + e + (int32_t)RES_MODELS * 8) % RES_MODELS);
    if ((e = plat_enc(EN_SELECT)) != 0) {
        page = (uint8_t)(((int32_t)page + e + (int32_t)NPAGE * 8) % (int32_t)NPAGE);
        ui.redraw = 1;
    }
    for (k = 0; k < 4u; k++)
        if ((e = plat_enc((int)(EN_K1 + k))) != 0) {
            uint32_t at = KNOB_AT[page * 4u + k];
            if (page == PAGE_ARP) {
                if (k == 0u) {
                    arp_mode = (uint8_t)clamp((int32_t)arp_mode + e, 0, (int32_t)ARP_MODES - 1);
                    if (arp_mode)
                        arp_last = arp_mode;
                } else if (k == 1u)
                    arp_bpm = (uint8_t)clamp((int32_t)arp_bpm + e, 40, 240);
                else if (k == 2u)
                    arp_div = (uint8_t)clamp((int32_t)arp_div + e, 0, 5);
                else
                    arp_oct = (uint8_t)clamp((int32_t)arp_oct + e, 1, 3);
                ui.redraw = 1;
            }
            if (at)
                    set_byte(at, (uint32_t)clamp((int32_t)bank[cur][at] + e, 0, at == R_OCT ? 4 : 99));
        }
    if (midi_pc) {
        uint32_t n = midi_pc - 1u;
        midi_pc = 0;
        select_patch(n);
    }
    if (keys != ui.keys || btn != ui.btn)
        ui.redraw = 1;
    ui.keys = keys;
    ui.btn = btn;
    plat_glow(1);
    plat_leds(btn | (dirty ? 1u << B_SAVE : 0u) | (frozen ? 1u << B_REC : 0u) | (arp_mode ? 1u << B_ARP : 0u), keys);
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
static uint32_t pl_strip;
static void draw_plate_strip(uint32_t strip)
{
    uint32_t m = bank[cur][R_MODEL], x, y;
    const uint32_t y0 = strip * (PL_H / PL_STRIPS);
    int32_t q, w, ring, e0, spread, gain;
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

static void draw_plate(void)                             /* all of it at once (a redraw of the whole screen) */
{
    uint32_t s;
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

static void draw(void)
{
    const uint8_t *p = bank[cur];
    char t[24];
    uint32_t k, now = plat_ms(), m = p[R_MODEL];
    const uint16_t hi = model_colour(m, 100), mid = model_colour(m, 45);
    cv_begin(240, 30, C_BLACK);
    if (now < ui.msg_until) {
        int32_t x = cv_text(8, 5, &FONT_B, ui.msg[0], C_WHITE);
        cv_text(x + 8, 5, &FONT_B, ui.msg[1], hi);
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
    touch_on(1);
    ui.redraw = 1;
    intro_begin();
}

void app_frame(void)
{
    static uint32_t last_tick, last_voices;
    uint32_t now = plat_ms();
    input();
    if (stats_req) {                         /* the load, for a script: F0 7D 42 4C, CPU %, overruns, voices, F7 */
        uint8_t f[8] = {0xF0, 0x7D, 0x42, 0x4C, 0, 0, 0, 0xF7};
        stats_req = 0;
        f[4] = (uint8_t)(plat_cpu_pct() & 0x7Fu);
        f[5] = (uint8_t)(plat_xruns() & 0x7Fu);
        f[6] = (uint8_t)(voices_now & 0x7Fu);
        plat_sysex_send(f, sizeof f);
    }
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
    if (ui.redraw) {
        ui.redraw = 0;
        draw();
        pl_last = now;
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
    else
        return 0;
    return 1;
}
#endif
