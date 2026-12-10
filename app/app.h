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
#define APP_TOUCH                        /* velocity and pressure from the keys (lib/touch.h) */

enum { OBJ_BANK, OBJ_PANEL, OBJ_NOBJ };  /* the 32 patches, and the panel calibration */
#define APP_STORE_MAP {0xFC000u, 0xDC000u}

void app_init(void);
void app_render(int32_t *lr, uint32_t n, uint32_t master_q12);
void app_panic(void);
void app_ui_init(void);
void app_frame(void);
void app_input_only(void);
void app_say(const char *a, const char *b);

#define APP_HOST_EXPECT
int app_expect(const char *what, int *got);
