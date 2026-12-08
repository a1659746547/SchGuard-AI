# 嵌入式 BSP 引脚连接与控制手册 — ESP32S3_AI_Voice_V2_20261208035551

> 由 **SchGuard-AI v1.0.0** 直接从原理图语义图自动生成（确保软硬件引脚 100% 一致，零手抄错误）

## 一、主控与供电概览

- **主控器件**：`U2` — `ESP32-S3-WROOM-1-N16R8`（平台：`ESP32`）
- **核心供电域**：`VDD_3V3_SYS (3.3V)`
- **已分配有效信号/电源引脚**：共 **21** 路

| 电源轨 | 标称/工作电压 | 上游来源 |
| --- | --- | --- |
| `VBUS_5V` | 5V (4.75~5.5V) | `外部输入` |
| `VBAT_3V7` | 3.7V (3~4.2V) | `VBUS_5V` |
| `VDD_3V3_SYS` | 3.3V (3.15~3.45V) | `外部输入` |

## 二、外设引脚连接关系与软件控制方式

| 功能分组 | 主控引脚 | 网络名 | 连接外设与引脚 | 方向 / 有效电平 | 控制方式与驱动配置建议 |
| --- | --- | --- | --- | --- | --- |
| I2S 音频采集（麦克风） | `IO4` (Pin 4) | `I2S_MIC_WS` | MK1 (INMP441).WS | Output / Protocol | **I2S 主时钟/帧同步输出 (Master SCK/WS)**<br>配置 I2S_NUM_0 标准模式：16kHz / 24bit 或 32bit，左声道（L/R=GND），开启 DMA 环形缓冲采集 PCM |
| I2S 音频采集（麦克风） | `IO5` (Pin 5) | `I2S_MIC_SCK` | MK1 (INMP441).SCK | Output / Protocol | **I2S 主时钟/帧同步输出 (Master SCK/WS)**<br>配置 I2S_NUM_0 标准模式：16kHz / 24bit 或 32bit，左声道（L/R=GND），开启 DMA 环形缓冲采集 PCM |
| I2S 音频采集（麦克风） | `IO6` (Pin 6) | `I2S_MIC_SD` | MK1 (INMP441).SD | Input / Protocol | **I2S 标准主模式数据输入 (RX)**<br>配置 I2S_NUM_0 标准模式：16kHz / 24bit 或 32bit，左声道（L/R=GND），开启 DMA 环形缓冲采集 PCM |
| I2S 音频播放（功放） | `IO7` (Pin 7) | `I2S_SPK_DIN` | U3 (MAX98357AETE+T).DIN | Output / Protocol | **I2S 标准主模式音频流输出 (TX)**<br>配置 I2S_NUM_1 标准模式：16kHz/24kHz 16bit 单声道输出至 MAX98357A（硬件固定 12dB 增益、左声道） |
| I2S 音频播放（功放） | `IO15` (Pin 8) | `I2S_SPK_BCLK` | U3 (MAX98357AETE+T).BCLK | Output / Protocol | **I2S 标准主模式音频流输出 (TX)**<br>配置 I2S_NUM_1 标准模式：16kHz/24kHz 16bit 单声道输出至 MAX98357A（硬件固定 12dB 增益、左声道） |
| I2S 音频播放（功放） | `IO16` (Pin 9) | `I2S_SPK_LRC` | U3 (MAX98357AETE+T).LRCLK | Output / Protocol | **I2S 标准主模式音频流输出 (TX)**<br>配置 I2S_NUM_1 标准模式：16kHz/24kHz 16bit 单声道输出至 MAX98357A（硬件固定 12dB 增益、左声道） |
| SPI 彩屏显示（ST7789） | `IO9` (Pin 17) | `LCD_DC` | J2 (PZ254V-11-08P).6 | Output / Active-High | **GPIO 推挽输出（0=发送命令 Command，1=发送像素数据 Data）**<br>配合 esp_lcd_panel_io_spi / LVGL 自动切换命令与显存数据 |
| SPI 彩屏显示（ST7789） | `IO10` (Pin 18) | `LCD_RES_N` | J2 (PZ254V-11-08P).5 | Output / Active-Low | **GPIO 推挽输出（低电平复位 ≥10ms 后拉高）**<br>屏幕初始化前拉低 20ms 再拉高等待 120ms |
| SPI 彩屏显示（ST7789） | `IO11` (Pin 19) | `LCD_MOSI` | J2 (PZ254V-11-08P).4 | Output / Protocol | **硬件 SPI 主机高速推送（建议 40MHz + DMA 双缓冲）**<br>使用 SPI2_HOST + DMA 刷屏（LVGL / TFT_eSPI），无需 MISO 线 |
| SPI 彩屏显示（ST7789） | `IO12` (Pin 20) | `LCD_SCLK` | J2 (PZ254V-11-08P).3 | Output / Protocol | **硬件 SPI 主机高速推送（建议 40MHz + DMA 双缓冲）**<br>使用 SPI2_HOST + DMA 刷屏（LVGL / TFT_eSPI），无需 MISO 线 |
| SPI 彩屏显示（ST7789） | `IO13` (Pin 21) | `LCD_BLK` | J2 (PZ254V-11-08P).8 | Output / Active-High | **PWM 占空比调光（LEDC）或 GPIO 高电平点亮背光**<br>建议绑定 LEDC PWM（5kHz, 8bit）实现平滑亮度调节与休眠息屏 |
| SPI 彩屏显示（ST7789） | `IO14` (Pin 22) | `LCD_CS_N` | J2 (PZ254V-11-08P).7 | Output / Active-Low | **SPI 片选信号（低电平选中，交由 SPI 硬件控制器管理）**<br>挂载至 SPI2_HOST 设备 cs_gpio_num，通信时自动拉低 |
| USB 原生通信 / 下载调试 | `IO19` (Pin 13) | `USB_DN` | USB1 (TYPE-C-31-M-12).DN2<br>USB1 (TYPE-C-31-M-12).DN1<br>D1 (USBLC6-2SC6).I/O2 | Bidirectional / Protocol | **原生 USB Serial/JTAG 或 USB CDC-ACM 协议栈**<br>ESP-IDF 启用 CONFIG_ESP_CONSOLE_USB_SERIAL_JTAG，支持免外置串口芯片一键烧录与日志输出 |
| USB 原生通信 / 下载调试 | `IO20` (Pin 14) | `USB_DP` | USB1 (TYPE-C-31-M-12).DP1<br>USB1 (TYPE-C-31-M-12).DP2<br>D1 (USBLC6-2SC6).I/O1 | Bidirectional / Protocol | **原生 USB Serial/JTAG 或 USB CDC-ACM 协议栈**<br>ESP-IDF 启用 CONFIG_ESP_CONSOLE_USB_SERIAL_JTAG，支持免外置串口芯片一键烧录与日志输出 |
| 按键 / 语音唤醒输入 | `IO0` (Pin 27) | `BOOT_KEY_N` | SW2 (TS-1187A-A-I-B).1 | Input / Active-Low | **GPIO 输入 + 开启内部上拉（按下接地为低电平），支持下降沿中断/防抖**<br>建议 20ms 消抖区分短按（打断/唤醒 AI 对话）与长按（配网/进入下载模式） |
| LED 状态指示灯 | `IO48` (Pin 25) | `LED_AI_STAT` | R8 (0603WAF1001T5E).1 | Output / Active-High | **GPIO 推挽输出高电平点亮（支持 PWM 呼吸灯效）**<br>可通过闪烁频率区分状态：快闪=配网中、呼吸=倾听/思考中、常亮=对话连接就绪 |
| 电源与地 | `GND` (Pin 1) | `GND` | USB1 (TYPE-C-31-M-12).GND<br>USB1 (TYPE-C-31-M-12).EH<br>R1 (0805W8F5101T5E).1<br>R2 (0805W8F5101T5E).1<br>C1 (CL10A106KP8NNNC).1<br>D1 (USBLC6-2SC6).GND | Power / Power | **硬件固定供电轨（无需软件配置）**<br>确认上电纹波与电压稳定后再初始化外设 |
| 电源与地 | `3V3` (Pin 2) | `VDD_3V3_SYS` | U1 (ME6211C33M5G-N).VOUT<br>C3 (CL21A226MAQNNNE).2<br>C4 (CL21B104KCFNNNE).2<br>R3 (0603WAF1001T5E).1<br>C6 (CL10A106KP8NNNC).2<br>C7 (CL21B104KCFNNNE).2 | Power / Power | **硬件固定供电轨（无需软件配置）**<br>确认上电纹波与电压稳定后再初始化外设 |
| 复位与使能 | `EN` (Pin 3) | `ESP_EN` | R4 (0603WAF1002T5E).1<br>C5 (CL10A105KB8NNNC).2<br>SW1 (TS-1187A-A-I-B).1 | Reset / Active-Low | **硬件 RC 延迟复位 + 复位按键拉低触发**<br>EN 引脚配 10kΩ 上拉 + 1µF 电容（τ≈10ms），低电平复位 |
| 电源与地 | `GND` (Pin 40) | `GND` | USB1 (TYPE-C-31-M-12).GND<br>USB1 (TYPE-C-31-M-12).EH<br>R1 (0805W8F5101T5E).1<br>R2 (0805W8F5101T5E).1<br>C1 (CL10A106KP8NNNC).1<br>D1 (USBLC6-2SC6).GND | Power / Power | **硬件固定供电轨（无需软件配置）**<br>确认上电纹波与电压稳定后再初始化外设 |
| 电源与地 | `GND` (Pin 41) | `GND` | USB1 (TYPE-C-31-M-12).GND<br>USB1 (TYPE-C-31-M-12).EH<br>R1 (0805W8F5101T5E).1<br>R2 (0805W8F5101T5E).1<br>C1 (CL10A106KP8NNNC).1<br>D1 (USBLC6-2SC6).GND | Power / Power | **硬件固定供电轨（无需软件配置）**<br>确认上电纹波与电压稳定后再初始化外设 |

## 三、嵌入式软件初始化顺序建议

1. **电源与复位稳定**：确认上电复位延迟完成（如 ESP32 `EN` RC 延迟 `τ≈10ms`），开启内置 Brownout 检测；
2. **日志与调试通道**：先初始化原生 USB Serial/JTAG 或 UART 日志口，便于查看后续外设自检信息；
3. **显示与指示外设**：初始化 SPI 彩屏（复位 → 发送初始化序列 → 开启 PWM 背光）及状态 LED；
4. **音频 / 通信总线**：分别初始化 I2S 采集通道（麦克风）与播放通道（功放），开启 DMA 缓冲与按键唤醒中断。