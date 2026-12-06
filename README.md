# DouyinPad · 抖音平板版

把抖音网页版封装成适配小米平板（HyperOS / Android 平板）的原生 App，并内置油猴脚本「抖音优化」，在抖音自带的设置菜单中加入「平板控制」入口。

> 包名 `com.dypad.tablet` ｜ 应用名「抖音平板版」｜ minSdk 29 ｜ targetSdk 35 ｜ 当前版本 1.0.8

## 下载

- 最新版本：[Releases](https://github.com/wxdsb998/DouyinPad/releases/latest)
- 直接下载 APK：[DouyinPad-1.0.8.apk](https://github.com/wxdsb998/DouyinPad/releases/download/v1.0.8/DouyinPad-1.0.8.apk)
- 历史版本：[全部 Releases](https://github.com/wxdsb998/DouyinPad/releases)

用平板浏览器打开上述链接即可直接下载安装，无需借助电脑。安装包 SHA-256 与版本变更见各 Release 说明。

---

## 简介

抖音官方并没有为平板提供横屏友好的客户端。本项目基于 Android `WebView` 加载 `https://www.douyin.com/`，配合 `document-start` 阶段的 JavaScript 注入，把桌面版网页打磨成接近原生平板 App 的体验：

- 用桌面 UA 拿到完整的网页版能力（不做降级、不裁剪功能）；
- 在页面主世界实现完整的 `GM_*` 运行时，使油猴脚本可以原样运行；
- 把脚本设置入口嵌入抖音网页版左下角的自带设置面板，无需任何悬浮窗。

## 核心特性

### 平板适配

| 能力 | 说明 |
| --- | --- |
| 桌面 UA | 以 Windows Chrome UA 加载，获得完整桌面版布局 |
| 全屏视频 | 接管 `onShowCustomView`，视频铺满整屏，退出后自动恢复系统栏避让 |
| 状态栏避让 | 处理 Android 15 强制 edge-to-edge，顶部状态栏 / 挖孔 / 底部手势条区域自动留空 |
| 屏幕常亮 | 检测到页面视频正在播放时自动保持亮屏，停止播放后立即恢复系统息屏策略 |
| 手势与缩放 | 关闭缩放与缩放控件，保留页面自身的滚动与手势逻辑 |
| 自由窗口 | `resizeableActivity` + HyperOS 平行视界 / 自由窗口适配声明 |
| 崩溃自恢复 | 渲染进程异常退出时自动重建 WebView 并恢复页面 |
| 文件与下载 | 支持网页文件选择、下载任务、地理位置提示等常见 WebView 能力 |

### 内置油猴脚本运行时

`app/assets_src/pad_shim.js` 在页面主世界实现了一套精简的 `GM_*` API：

- `GM_getValue` / `GM_setValue` / `GM_deleteValue` / `GM_listValues`（由原生 `SharedPreferences` 持久化）
- `GM_registerMenuCommand` / `GM_unregisterMenuCommand`（菜单命令映射到原生菜单）
- `GM_xmlhttpRequest`（跨域请求经原生网络栈转发）
- `GM_download`（下载转交原生下载管理器）

同时包含编解码能力诚实层：对直播页屏蔽不可用的 HEVC / AV1，并对 RTC SDP 做 720p 钳制，规避部分平板 WebView 直播黑屏的问题。

### 平板控制入口

「平板控制」以两条互补策略注入，登录与否都能看到：

1. **策略 A**：登录后点击左下角齿轮，在抖音自带设置面板底部追加「平板控制」分组；
2. **策略 B**：未登录 / 精选布局下抖音不渲染该面板，直接在左侧导航栏底部注入同风格入口，点开为自有深色菜单。

菜单项：`打开脚本设置`、`脚本菜单`、`返回上一页`、`回到首页`、`刷新页面`、`适配诊断`。

> 菜单模块与油猴脚本完全解耦：即使脚本执行出错，平板控制入口依然可用。

### 启动页

原生自绘的「双影故障」动效：以抖音品牌色 `#25F4EE` / `#FE2C55` 生成两个色偏副本，正弦错位抖动、呼吸缩放，加载完成后淡出，无第三方动画依赖。启动页同时展示标题、加载提示与作者 GitHub 用户名。

## 目录结构

```
DouyinPadApp/
├── app/
│   ├── AndroidManifest.xml          # 包名、权限、SDK 版本、Activity 配置
│   ├── java/com/dypad/tablet/
│   │   ├── MainActivity.java        # WebView 容器、注入、原生桥、全屏与生命周期
│   │   └── SplashView.java          # 启动页双影故障动效（自绘）
│   ├── assets_src/                  # 注入源码（开发时编辑这里）
│   │   ├── pad_shim.js              # GM_* 运行时 + 站点守卫 + 屏幕常亮看门狗
│   │   └── pad_menu.js              # 平板控制入口与菜单面板
│   ├── assets/
│   │   └── pad_bundle.js            # 由 tools/build_bundle.py 生成的注入包（随包分发）
│   └── res/                         # 图标、颜色、字符串、主题
├── tools/
│   ├── build_bundle.py              # 拼装注入包（shim + 依赖库 + 油猴脚本 + 菜单）
│   ├── add_dex.py                   # 将 classes.dex 写入 APK
│   ├── make_icons.py                # 生成多密度启动图标
│   ├── webkit-classes.jar           # androidx.webkit 类库（构建输入）
│   └── annotation.jar               # androidx.annotation 类库（构建输入）
├── build.ps1                        # 一键构建脚本
├── .gitignore
├── CHANGELOG.md
└── LICENSE
```

## 环境依赖

| 依赖 | 版本 / 说明 |
| --- | --- |
| Windows | PowerShell 5.1 及以上 |
| JDK | 21（`JAVA_HOME` 需指向 JDK 21） |
| Android SDK Build-Tools | 35.x（含 `aapt2`、`d8`、`zipalign`、`apksigner`） |
| Android Platform | `android-35`（即 `android.jar`） |
| androidx.webkit | 1.11.0（需 `webkit-classes.jar`） |
| androidx.annotation | 提供 `annotation.jar` |
| Python | 3.x（构建注入包与打包 dex 使用） |
| Node.js | 可选，用于注入包的语法校验 |

目录约定：SDK 相关依赖放置在 `tools/` 下（已被 `.gitignore` 排除，需自行下载）：

```
tools/
├── sdk/build-tools/<version>/        # aapt2 / d8 / zipalign / apksigner
├── sdk/platforms/android-35/android.jar
├── webkit-classes.jar
└── annotation.jar
```

获取方式（示例）：

- Build-Tools / Platform：Android Studio SDK Manager，或 Google 官方仓库 `repository2-1.xml` 中的 `build-tools_r35*windows.zip`、`platform-35_r*.zip`；
- androidx.webkit 1.11.0：从 Google Maven 下载 AAR 后解压，将 `classes.jar` 重命名为 `webkit-classes.jar`；
- androidx.annotation：同理解压 AAR 取得 `classes.jar`，命名为 `annotation.jar`。

## 快速开始

```powershell
# 1. 进入项目目录
cd DouyinPadApp

# 2. （可选）修改注入源码后重新生成注入包
python tools/build_bundle.py

# 3. 构建 APK
powershell -ExecutionPolicy Bypass -File .\build.ps1
```

构建完成后产物位于 `dist/DouyinPad-<version>.apk`，脚本会打印 APK 大小与 SHA-256。

首次构建时若 `tools/release.jks` 不存在，`build.ps1` 会自动生成一个本地签名密钥。**请在发布前替换为你自己的密钥**，不要将他人的签名文件提交进仓库（已在 `.gitignore` 中排除）。

签名口令支持通过环境变量覆盖：

```powershell
$env:DYPAD_STORE_PASS = "你的口令"
$env:DYPAD_KEY_PASS   = "你的口令"
```

## 安装部署

1. 在平板浏览器打开 [Releases](https://github.com/wxdsb998/DouyinPad/releases/latest) 下载 APK；
   也可以把 `dist/DouyinPad-*.apk` 传到平板（USB / adb / 网盘均可）：

   ```powershell
   adb install -r .\dist\DouyinPad-1.0.8.apk
   ```

2. 首次安装需在系统设置中允许「安装未知来源应用」。
3. 小米 / HyperOS 建议将本应用加入**电池优化白名单**（设置 → 应用设置 → 抖音平板版 → 省电策略 → 无限制），避免系统在后台限制网络导致直播中断。

## 使用示例

- **进入平板控制**：登录后点左下角齿轮 → 面板底部「平板控制」；未登录时点左侧栏底部的「平板控制」图标。
- **打开脚本设置**：平板控制 →「打开脚本设置」，直接唤出内置油猴脚本的设置界面。
- **脚本菜单**：平板控制 →「脚本菜单」，与油猴菜单命令一一对应。
- **适配诊断**：平板控制 →「适配诊断」，可复制注入状态、注入模式、屏幕常亮状态、脚本状态等信息，便于反馈问题。

调试：应用已开启 WebView 远程调试。连接 USB 后访问 `chrome://inspect` 即可调试页面主世界；原生日志可用 `adb logcat -s DouyinPadJS` 查看页面 JS 报错。

## 重新生成注入包

`app/assets/pad_bundle.js` 由以下部分按顺序拼接生成：

1. `app/assets_src/pad_shim.js`（GM 运行时）
2. `tools/libs/` 中缓存的第三方库（Pops / Qmsg / DOMUtils / Utils 等，首次运行自动从 CDN 下载并缓存）
3. 油猴脚本「抖音优化」源码
4. `app/assets_src/pad_menu.js`（平板控制入口）
5. 启动调用（位于文件末尾，确保所有定义完成后再执行）

油猴脚本源码路径默认为本地开发路径，可通过环境变量指定：

```powershell
$env:DYPAD_USERSCRIPT = "D:\path\to\抖音优化.user.js"
python tools/build_bundle.py
```

> 注意：启动调用必须位于 bundle 末尾。`document-start` 注入时 `documentElement` 可能已存在，若启动器先于后续定义执行，用户脚本与菜单会被静默跳过（1.0.2 修复的正是该问题）。

## 常见问题

| 现象 | 处理 |
| --- | --- |
| 直播 2 分钟后自动息屏 | 1.0.7 起已内置屏幕常亮；若仍息屏，检查 HyperOS 是否对该应用启用了强制省电 |
| 直播画面黑屏、只有声音 | 内置编解码诚实层会屏蔽不可用的 HEVC/AV1；若仍异常，用「适配诊断」反馈机型与状态 |
| 弹幕卡顿 | 1.0.7 起已对 DOM 监听做节流与限频；如仍有卡顿请提供机型与页面 |
| 设置里找不到「平板控制」 | 未登录时请用左侧栏底部入口；登录后请点左下角齿轮 |
| 页面顶部被状态栏遮挡 | 1.0.3 起已做 insets 避让；若异常请反馈系统版本 |

## 贡献指南

欢迎提交 Issue 与 Pull Request。

1. Fork 本仓库并从 `main` 拉出特性分支：`feat/xxx`、`fix/xxx`；
2. 修改注入逻辑时优先编辑 `app/assets_src/`，并运行 `python tools/build_bundle.py` 重新生成 `pad_bundle.js`；
3. 提交信息遵循 [Conventional Commits](https://www.conventionalcommits.org/)：`feat:`、`fix:`、`docs:`、`refactor:`、`chore:` 等；
4. 提交前请确认：
   - 未包含 `dist/`、`build/`、`tools/sdk/` 等构建产物与本地依赖；
   - 未提交任何签名文件或密钥；
   - 涉及页面结构判断的逻辑，请在真实页面验证后再提交；
5. 在 PR 描述中说明变更动机、影响范围与验证方式（机型 / 系统版本 / 复现步骤）。

## 许可证

本项目以 [MIT License](LICENSE) 开源。

内置的油猴脚本「抖音优化」版权归其原作者所有，本项目仅作个人集成使用；抖音网页版及其中所有内容的版权归字节跳动及相关权利人所有。

## 免责声明

本项目为个人学习与研究用途的 WebView 封装，**与抖音、字节跳动无任何关联**，不包含、不分发官方客户端代码。使用者需自行登录本人账号并遵守平台服务条款；因使用本项目产生的一切后果由使用者自行承担。
