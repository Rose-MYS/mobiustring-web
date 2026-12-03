# 莫比乌斯带上的弦线画 · 网页复现

**在线试玩：<https://rose-mys.github.io/mobiustring-web/>**

复现论文 *MöbiuString: Structured String Art via Optimizing Generatrices on the Möbius Strip*（[arXiv:2611.33918](https://arxiv.org/abs/2611.33918)）。作者没有公开代码，这里只参照论文正文写成，不是官方实现。纯 HTML + JavaScript，不用装任何东西，下载后双击 `index.html` 也能打开。

![512 根线的成品](docs/gallery-512.png)

## 论文在做什么

弦线画就是在钉子之间绕线拼出一张图。一根弦就是「两根钉子」，不分先后。把所有可能的弦摆进一张三角形的针号图，图的上边和左边其实是同一批弦，粘起来就是一条**莫比乌斯带**。在这张图上画一小段斜线（论文叫**母线**），就得到一整族排列整齐的弦：斜率 +1 的弦都和同一个小圆相切，斜率 −1 的弦互相平行。论文用若干条母线、每条一种颜色去拼图，再联合优化位置和颜色，得到比「每次挑一根最有用的线」（贪心法）更整齐的弦线画。

## 结果（和论文对照）

| 论文说 | 我们 |
|---|---|
| 附录 A.5：斜率 +1 的弦和同心圆相切、斜率 −1 的弦平行 | ✓ 测试 03、04，误差 < 1e-9 |
| 比传统方法好 | ✓ 512 根线时 SSIM 和颜色误差都赢贪心法（蝴蝶 0.839 / 0.091 对 0.777 / 0.172；帐篷 0.845 / 0.089 对 0.710 / 0.248）；颜色误差每一组都赢；128 根时 SSIM 输 |
| 实际线数接近预算 | ✓ 128 → 134 / 166，512 → 528 / 561 |
| 消融：去掉母线 → 乱；去掉接缝处理 → 接缝处断开；去掉重搜 → 多余错线 | ✓ SSIM 约 0.84 → 0.77 / 0.76 / 0.82；重搜是简化版，影响较小 |
| 附录 D：去掉数量损失，线变少（526 → 310） | ✗ 方向相反：我们线变多（528 → 723）。共同点是没有数量损失时线数偏离预算 |

![线数对比](docs/budget.png)

![消融](docs/ablation.png)

和论文的差别：论文用 SAM 2 分区域、LPIPS / DINO 打分、两个公开数据集、显卡；这里用前景轮廓当一个区域，用 SSIM 和模糊后的颜色误差打分，测试图是代码画的 3 张（蝴蝶、帐篷、爱心），对比对象是自己按经典做法写的贪心法（同一套钉子和候选弦），所以数字不能和论文直接比。基准共 30 组，跑完 23 组：爱心图 256 根贪心和 512 根的 7 组没跑。

## 网页上能玩什么

- **莫比乌斯带上的弦**：在针号图上拖动母线，右边实时显示圆上的一族弦；可调斜率、钉子数、截距、长度，有「切圆」「平行」「跨接缝」三个预设。
- **图片变弦线画**：选图片（或上传白底图片）、线的根数，用我们的方法或贪心法生成，可勾选四项消融；下方有完整离线结果。

![讲解页](docs/screenshot-explain.png)

![生成页](docs/screenshot-generate.png)

网址末尾加 `?demo=explain` 或 `?demo=generate` 会自动演示。

## 文件

| 文件 | 内容 |
|---|---|
| `src/chord.js` | 弦空间：针号规范化、母线生成弦、带莫比乌斯接缝的距离、Hough 坐标 |
| `src/pins.js` | 从图片取前景、沿轮廓放钉子、候选弦 |
| `src/render-core.js` | 高斯条带渲染多层弦，及其反向梯度 |
| `src/optimize.js` | 母线 + 颜色联合优化（软门、退火、数量损失、重搜）和贪心对照，可分段运行（网页不卡） |
| `src/metrics.js`、`src/targets.js` | SSIM、颜色误差；三张测试图 |
| `src/view.js`、`src/ui.js`、`index.html`、`style.css` | 画面和交互 |
| `tools/run-benchmark.js` | 离线基准，生成 `data/results.*` 和 `data/img/`：`node tools/run-benchmark.js`（`BENCH_RESUME=1` 续跑） |
| `tests/stringart.test.js` | 16 条测试：附录 A.5 几何、接缝连续、梯度有限差分、分段与一次跑完结果相同等。运行：`node tests/stringart.test.js` |

## English

A browser reproduction of arXiv:2611.33918 (the authors released no code), written from the paper alone; not the official implementation. Chords on a circle live on a Möbius strip; a short line ("generatrix") in pin-index space yields a family of tidy chords (slope +1: tangent to a concentric circle; slope −1: parallel). Generatrices and layer colours are optimised jointly with soft gates, annealing, a count loss and periodic re-search. Results with SSIM / blurred colour error instead of LPIPS / DINO: at 512 strings we beat a classic greedy baseline on both metrics (butterfly 0.839 / 0.091 vs 0.777 / 0.172; tent 0.845 / 0.089 vs 0.710 / 0.248) and on colour error at every budget; ablations match the paper's Fig. 5; removing the count loss overshoots the budget (528 → 723) instead of undershooting as in the paper's appendix D. 23 of 30 benchmark runs completed. Plain HTML + JavaScript, no dependencies; 16 Node tests.

## License

MIT
