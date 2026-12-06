# DouyinPad · 抖音平板版

把抖音网页版封装成适配 Android 平板（小米 / HyperOS）的原生 App，内置油猴脚本「抖音优化」，并在抖音自带设置菜单中加入「平板控制」入口。

> 包名 `com.dypad.tablet` ｜ minSdk 29 ｜ targetSdk 35 ｜ 版本 1.0.8

## 下载

- 最新版：[Releases](https://github.com/wxdsb998/DouyinPad/releases/latest)
- 直接下载：[DouyinPad-1.0.8.apk](https://github.com/wxdsb998/DouyinPad/releases/download/v1.0.8/DouyinPad-1.0.8.apk)
- 国内加速：[加速下载 APK](https://ghfast.top/https://github.com/wxdsb998/DouyinPad/releases/download/v1.0.8/DouyinPad-1.0.8.apk)

大陆网络直连 GitHub 通常只有几十 KB/s，建议用加速链接（实测约 120 KB/s，5 秒左右下完）。平板浏览器打开即可安装，无需电脑。

## 功能

- 桌面 UA 加载抖音网页版，保留完整桌面布局
- 全屏视频、状态栏避让、自由窗口（平行视界）适配
- 视频播放时自动保持屏幕常亮
- 内置 `GM_*` 运行时，油猴脚本可直接运行
- 「平板控制」入口嵌入抖音自带设置面板，另在左侧栏提供备用入口
- 直播页屏蔽不可用的 HEVC / AV1，规避黑屏
- 渲染进程崩溃自动恢复，支持文件选择与下载

## 构建

依赖：Windows + JDK 21、Android SDK Build-Tools 35、Platform `android-35`、Python 3。`tools/` 下的 SDK 与 jar 需自行下载（已被 `.gitignore` 排除）。

```powershell
python tools/build_bundle.py    # 可选：修改注入源码后重新生成注入包
powershell -ExecutionPolicy Bypass -File .\build.ps1
```

产物：`dist/DouyinPad-<version>.apk`。首次构建会自动生成 `tools/release.jks`，发布前请替换为自己的密钥；口令可用 `DYPAD_STORE_PASS` / `DYPAD_KEY_PASS` 覆盖。

## 安装

1. 平板浏览器从 [Releases](https://github.com/wxdsb998/DouyinPad/releases/latest) 下载 APK；或用 `adb install -r dist\DouyinPad-1.0.8.apk`
2. 允许「安装未知来源应用」后安装
3. HyperOS 建议将本应用加入电池优化白名单，避免后台限网导致直播中断

## 使用

登录后点左下角齿轮 → 面板底部「平板控制」；未登录时点左侧栏底部「平板控制」图标。

菜单包含：打开脚本设置、脚本菜单、返回上一页、回到首页、刷新页面、适配诊断。

调试：已开启 WebView 远程调试，USB 连接后访问 `chrome://inspect`；页面 JS 日志见 `adb logcat -s DouyinPadJS`。

## 常见问题

| 现象 | 处理 |
| --- | --- |
| 直播仍息屏 | 检查 HyperOS 是否对该应用启用强制省电 |
| 直播黑屏有声音 | 用「适配诊断」复制状态后反馈 |
| 弹幕卡顿 | 提供机型与页面后反馈 |
| 找不到「平板控制」 | 未登录用左侧栏入口，登录后点左下角齿轮 |

## 许可证

[MIT](LICENSE)。内置油猴脚本「抖音优化」版权归原作者所有，本项目仅作个人集成。

## 免责声明

个人学习用途的 WebView 封装，与抖音、字节跳动无任何关联，不包含官方客户端代码。使用者需自行登录本人账号并遵守平台服务条款。
