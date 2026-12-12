/* SPDX-License-Identifier: MPL-2.0 */
/* BLOOM: nonlinear resonators (dsp/res.h) in a room (dsp/space.h). */
#pragma once
#include <stdint.h>
#include "plat.h"

#define APP_NAME "BLOOM"
#define APP_SPLASH_RGB RGB(90, 200, 170)
#define APP_SPLASH                       /* dark at power-on; the name is drawn in sand by the app (app.c, boot) */
void app_splash(void);
#define APP_BLOCK 256u
#define APP_CANVAS_PX (240u * 72u)       /* the tallest band drawn is 66 lines: the rest of the default canvas is the patterns' */
#define APP_TOUCH                        /* velocity and pressure from the keys (lib/touch.h) */

/* the patches and the panel calibration; then the sequencer's four projects, each its settings and its six patterns
 * (an object: two 4 KiB sectors). Project 1's first five come first, where the first sequencer build kept its one
 * set; then which project is open; then projects 2 to 4's first five; then each project's patterns E and F (added
 * after 0.4.1, whose projects are read as they are: app.c sq_read) */
enum { OBJ_BANK, OBJ_PANEL, OBJ_PROJ1, OBJ_PROJ1_PAT, OBJ_SET = OBJ_PROJ1 + 5, OBJ_PROJ2, OBJ_EXT = OBJ_PROJ2 + 15, OBJ_NOBJ = OBJ_EXT + 8 };
#define APP_STORE_MAP {0xFC000u, 0xDC000u, 0xDA000u, 0xD8000u, 0xD6000u, 0xD4000u, 0xD2000u, 0xD0000u, \
                       0xCE000u, 0xCC000u, 0xCA000u, 0xC8000u, 0xC6000u, 0xC4000u, 0xC2000u, 0xC0000u, 0xBE000u, 0xBC000u, \
                       0xBA000u, 0xB8000u, 0xB6000u, 0xB4000u, 0xB2000u, \
                       0xB0000u, 0xAE000u, 0xAC000u, 0xAA000u, 0xA8000u, 0xA6000u, 0xA4000u, 0xA2000u}

void app_init(void);
void app_render(int32_t *lr, uint32_t n, uint32_t master_q12);
void app_panic(void);
void app_ui_init(void);
void app_frame(void);
void app_input_only(void);
void app_say(const char *a, const char *b);

#define APP_HOST_EXPECT
int app_expect(const char *what, int *got);

/* the person's own reels as one file a computer writes (the platform's companion service: fm1.toml companion = true;
 * docs/REELS-FORMAT.md): "reels", laid over the spare flash's windows (reelmap.h), checked by TAPE before it counts */
#define APP_FILES
int app_file(uint32_t i, plat_file_info_t *f);
int app_file_read(uint32_t i, uint32_t off, uint8_t *dst, uint32_t n);
int app_file_begin(uint32_t i, uint32_t size);
int app_file_write(uint32_t i, uint32_t off, const uint8_t *src, uint32_t n);
int app_file_commit(uint32_t i, uint32_t size, uint32_t crc);
int app_file_delete(uint32_t i);
int app_file_busy(void);                 /* 1 while the sequencer plays: no bank written or deleted then */
