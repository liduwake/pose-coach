# 姿势教练 pose-coach

在 iPhone 上用摄像头检测锻炼姿势的网页 app。用 Safari 打开 https://liduwake.github.io/pose-coach/ ，点分享按钮 →「添加到主屏幕」，就能像 app 一样使用。

- 动作：深蹲、罗马尼亚硬拉、箭步蹲
- 自动计次、语音报数和纠错提示，训练记录保存在手机上
- 姿态识别用 MediaPipe Pose Landmarker（lite 模型），全部在手机本地运行，视频不上传

文件：`index.html` 界面和摄像头，`logic.js` 动作判断规则和阈值，`vendor/` 里是 MediaPipe 1.4.0 和模型（Apache 2.0）。
