# 忍法帖 · 结印之阵（Naruto Hand-Seal 3D Web Game）

纯浏览器本地运行的 3D 火影忍者手势结印网页游戏：无需 VR、无需手柄，直接对着电脑摄像头比出十二地支结印手势，即可实时驱动 3D 鸣人模型同步结印，并释放水、火双系六大经典忍术。

## 核心特性

- **纯本地低延迟 AI 结印识别（~40ms）**
  - 基于 Web Worker + `onnxruntime-web`（WASM）本地运行 `YOLOX-Nano` 14 类手印检测模型，视频帧全程在浏览器本地推理，**不上传任何画面或隐私数据**。
  - 右侧自带**十二地支实时对照图鉴**，支持实时高亮下一步所需手印，并可点击或按键手动结印。
- **双难度结印模式**
  - **疾速三印**：每个忍术 3 个核心印，新手秒上手。
  - **标准结印**：还原原作多印连续结印（如豪火球 6 印 `巳→未→申→亥→午→寅`、水鲛弹 7 印 `寅→丑→辰→卯→酉→辰→未`）。
- **鸣人 3D 模型 53 根骨骼双骨 IK 联动**
  - 实时解析双骨手臂 IK 与十指关节姿态，覆盖全部 14 种火影手印（子、丑、寅、卯、辰、巳、午、未、申、酉、戌、亥、壬、合掌），你结什么印，鸣人就跟着结什么印。
- **水、火两系六大 3D 体积特效忍术**
  - **火遁 · 豪火球之术**：3 万体素实时 3D 流体网格 + 翻滚火焰烟雾 Flipbook + 物理弹跳火星。
  - **火遁 · 凤仙花之术**：12 连发体积彗星火球 + 暗藏高速旋转手里剑（凤仙花爪红）+ 多点连爆。
  - **火遁 · 龙火之术**：贴地 S 型盘旋东方火龙（可动下颚/尖牙/火焰背鳍/四爪）+ 3D 流体尾焰。
  - **水遁 · 水乱波之术**：高压水平水炮 + 三重螺旋浪花带 + 3D 光线步进水花穹顶。
  - **水遁 · 水鲛弹之术**： sculpted 大白鲨水弹咬合冲锋 + 11 米冲天水柱与地面弹跳水花。
  - **水遁 · 水龙弹之术**：漩涡升腾 + 盘空巨型水龙 + 13 米海啸砸落与双侧巨浪。
- **视角、光影与 WebAudio 音效**
  - 支持一键切换**第一 / 第三视角**（`V`）、右键 360° 环绕与滚轮缩放、**月夜 / 白昼**光影切换（`N`），以及全程序化合成的拍子木结印声与六大忍术专属音效。

## 快速开始

> 依赖 Node.js 18+，建议使用支持 WebGL2 与摄像头的现代桌面浏览器（Chrome / Edge / Safari）。

```bash
npm install
npm run dev
```

启动后访问终端提示的本地地址（默认 `http://localhost:5175/`）：
- 点击 **开启摄像头结印** 即可对着摄像头实时结印释放忍术；
- 或点击 **无摄像头体验（键盘/点击）** 直接体验全部忍术与 3D 结印动画。

`npm install` 会自动通过 `scripts/copy-ort-wasm.mjs` 将 `onnxruntime-web` 的 WASM 运行时复制到 `public/ort/`，无需手动配置。

## 打包 Windows 独立安装包（.exe）

项目内置 Electron + NSIS 桌面打包配置（通过 `127.0.0.1` 本地安全服务自动放行摄像头权限，无需用户安装 Node.js 或配置浏览器）：

```bash
npm install
npm run dist:win
```

安装包将输出至 `release/Naruto-HandSeal-Setup-1.0.0-x64.exe`。仓库同时配置了 `.github/workflows/build-windows.yml`，在 GitHub Actions 页面点击 **Run workflow** 或推送 `v*` 标签即可由原生 Windows Runner 自动构建。

## 操作快捷键

| 按键 / 操作 | 功能 |
|---|---|
| `Q` / `E` 或底部技能栏 | 切换 6 种水 / 火系忍术 |
| `C` | 开启 / 关闭摄像头 AI 结印识别 |
| `1–9` `0` `-` `=` `M` `Backspace` | 手动触发对应十二地支手印 / 合掌清空 |
| `Space` | 自动演示当前忍术完整结印并释放 |
| `V` | 切换第三视角 / 第一视角 |
| 鼠标右键拖拽 / 滚轮 | 360° 环绕观察鸣人 / 拉近拉远镜头 |
| `N` | 切换月夜 / 白昼光影氛围 |
| `G` | 展开 / 收起右侧十二地支图鉴 |
| `R` | 复原被击碎的训练木桩 |

## 目录结构

```text
├── index.html                  # 主界面与 HUD 结构
├── scripts/copy-ort-wasm.mjs   # postinstall 自动复制 ONNX Runtime WASM
├── public/
│   ├── models/                 # naruto.glb 角色模型、yolox_nano.onnx 结印模型与开源协议
│   ├── seals/                  # 十二地支手印参考图
│   └── vfx/                    # 火焰 / 烟雾 Flipbook 序列帧贴图
└── src/
    ├── audio/SoundEngine.ts    # WebAudio 程序化火影音效引擎
    ├── character/              # 鸣人 53 骨骼双骨 IK 与 14 手印姿态系统
    ├── jutsu/                  # 十二地支定义、6 大忍术配置与结印序列状态机
    ├── tracking/               # Web Worker + YOLOX-Nano 本地手势推理管线
    ├── ui/Hud.ts               # 游戏内 HUD 与图鉴交互
    ├── vfx/                    # 3D 体积流体、水火着色器与 6 大忍术特效实现
    └── world/                  # 木叶峡谷训练场与可破坏训练木桩
```

## 致谢与许可

- 手印识别模型与参考图基于 MIT 协议的 [NARUTO-HandSignDetection](https://github.com/Kazuhito00/NARUTO-HandSignDetection)（见 `public/models/LICENSE-NARUTO-HandSignDetection.txt`）。
- 3D 渲染基于 [Three.js](https://threejs.org/)，本地推理基于 [ONNX Runtime Web](https://onnxruntime.ai/)。
