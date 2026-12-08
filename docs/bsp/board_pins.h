/**
 * @file board_pins.h
 * @brief Auto-generated Embedded BSP Pin Definitions for ESP32S3_AI_Voice_V2_20261208035551
 * @mcu U2 (ESP32-S3-WROOM-1-N16R8) | Supply: VDD_3V3_SYS (3.3V)
 * @note Generated directly from schematic netlist by SchGuard-AI v1.0.0
 */
#ifndef BOARD_PINS_ESP32S3_AI_VOICE_V2_20261208035551_H
#define BOARD_PINS_ESP32S3_AI_VOICE_V2_20261208035551_H

/* ==================== I2S 音频采集（麦克风） ==================== */
#define PIN_I2S_MIC_WS               4      /* IO4 (Pin 4) | Output, Protocol | I2S 主时钟/帧同步输出 (Master SCK/WS) */
#define PIN_I2S_MIC_SCK              5      /* IO5 (Pin 5) | Output, Protocol | I2S 主时钟/帧同步输出 (Master SCK/WS) */
#define PIN_I2S_MIC_SD               6      /* IO6 (Pin 6) | Input, Protocol | I2S 标准主模式数据输入 (RX) */

/* ==================== I2S 音频播放（功放） ==================== */
#define PIN_I2S_SPK_DIN              7      /* IO7 (Pin 7) | Output, Protocol | I2S 标准主模式音频流输出 (TX) */
#define PIN_I2S_SPK_BCLK             15     /* IO15 (Pin 8) | Output, Protocol | I2S 标准主模式音频流输出 (TX) */
#define PIN_I2S_SPK_LRC              16     /* IO16 (Pin 9) | Output, Protocol | I2S 标准主模式音频流输出 (TX) */

/* ==================== SPI 彩屏显示（ST7789） ==================== */
#define PIN_LCD_DC                   9      /* IO9 (Pin 17) | Output, Active-High | GPIO 推挽输出（0=发送命令 Command，1=发送像素数据 Data） */
#define PIN_LCD_DC_ACTIVE_LEVEL      1
#define PIN_LCD_RES_N                10     /* IO10 (Pin 18) | Output, Active-Low | GPIO 推挽输出（低电平复位 ≥10ms 后拉高） */
#define PIN_LCD_RES_N_ACTIVE_LEVEL   0
#define PIN_LCD_MOSI                 11     /* IO11 (Pin 19) | Output, Protocol | 硬件 SPI 主机高速推送（建议 40MHz + DMA 双缓冲） */
#define PIN_LCD_SCLK                 12     /* IO12 (Pin 20) | Output, Protocol | 硬件 SPI 主机高速推送（建议 40MHz + DMA 双缓冲） */
#define PIN_LCD_BLK                  13     /* IO13 (Pin 21) | Output, Active-High | PWM 占空比调光（LEDC）或 GPIO 高电平点亮背光 */
#define PIN_LCD_BLK_ACTIVE_LEVEL     1
#define PIN_LCD_CS_N                 14     /* IO14 (Pin 22) | Output, Active-Low | SPI 片选信号（低电平选中，交由 SPI 硬件控制器管理） */
#define PIN_LCD_CS_N_ACTIVE_LEVEL    0

/* ==================== USB 原生通信 / 下载调试 ==================== */
#define PIN_USB_DN                   19     /* IO19 (Pin 13) | Bidirectional, Protocol | 原生 USB Serial/JTAG 或 USB CDC-ACM 协议栈 */
#define PIN_USB_DP                   20     /* IO20 (Pin 14) | Bidirectional, Protocol | 原生 USB Serial/JTAG 或 USB CDC-ACM 协议栈 */

/* ==================== 按键 / 语音唤醒输入 ==================== */
#define PIN_BOOT_KEY_N               0      /* IO0 (Pin 27) | Input, Active-Low | GPIO 输入 + 开启内部上拉（按下接地为低电平），支持下降沿中断/防抖 */
#define PIN_BOOT_KEY_N_ACTIVE_LEVEL  0

/* ==================== LED 状态指示灯 ==================== */
#define PIN_LED_AI_STAT              48     /* IO48 (Pin 25) | Output, Active-High | GPIO 推挽输出高电平点亮（支持 PWM 呼吸灯效） */
#define PIN_LED_AI_STAT_ACTIVE_LEVEL 1

#endif /* BOARD_PINS_ESP32S3_AI_VOICE_V2_20261208035551_H */
