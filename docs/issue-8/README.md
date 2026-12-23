# Sanaka Issue #8 · 浏览器双开画面残留

[GitHub 原始报告与现场截图](https://github.com/steve372a/sanaka/issues/8) · [复现指南](复现指南.md) · [实验论文](论文.md) · [旧版数据](results/tag.json) · [修复版数据](results/fixed.json)

**两台浏览器可以同时观看同一台虚拟机。** 在两台 Edge 同时观看的对照实验中，正常移动窗口没有自然触发原报告的故障。人为让 B 漏绘一次之后，旧显示组件停留在错误画面，修复版自动恢复。下图截取两组实验中相同的静止时刻。

![两浏览器与来宾参考帧的对照](comparison.png)

| 窗口静止后的原始画面 | 浏览器 A | 浏览器 B | 来宾参考 |
| --- | --- | --- | --- |
| 0.0.4 标签的显示组件 | [A](results/tag-recovered-0.png) | [B 有残留](results/tag-recovered-1.png) | [QEMU](results/tag-recovered-qemu.png) |
| 修复版 | [A](results/fixed-recovered-0.png) | [B 已恢复](results/fixed-recovered-1.png) | [QEMU](results/fixed-recovered-qemu.png) |

图中的窗口由 [512 字节引导程序](repro/window.asm) 在测试来宾内绘制。每次按键只移动一个窗口。原始 PNG 取自浏览器画布和 QEMU 屏幕导出，拼图只加了说明。没有使用报告者的虚拟磁盘或用户个人桌面。

网页服务和 noVNC 显示组件的 [17 项回归检查](results/vitest.txt) 全部通过。自动实验额外覆盖同一端口双客户端、受控漏绘、焦点恢复、刷新重新接入和退回单客户端。
