<!-- deep-ptc:project-cards v1 next=R1,F1,Q1,T9 -->
# Project cards

> Maintained by Deep PTC in DeepSeek Harness: edit in a Deep PTC conversation, view 特点卡片 / Project cards.
> User-approved settings guide this project. Features and requirements are records that can be checked and corrected.

## Completed tasks / 已完成任务
<!-- card id=tasks kind=tasks rev=8 updated=2026-12-05T06:31:54.176Z -->

- **T1** [done] 核对 C:\moj 项目中 AGENT.md 的描述与项目实际情况是否一致，并更正不准确之处。 — 核对 AGENT.md 并更正 15 处；已追加 log.md 记录；未提交 git。 (12/02)
- **T2** [done] 定位子 agent 产出的、按比赛（HA 与 MO）分区、以技巧文件夹组织的题目分类成果，并抽样核查其准确性。 — 定位 HA(507)/MO(1329) 技巧分类产物，抽 14 道人工判标：9 通过、1 明确归错、4 存疑；结构体检全部通过；未改动分类数据。 (12/02)
- **T3** [done] 执行第 2、3 项：把 HA2420 从 GE-DECOMP 改到 GE-RATIO 并扫描同类错标；复核 4 道存疑； — 修 HA2420 归错、MO 三处降噪、NT-FACTOR 改名 NT-IDENT；索引与报告计数同步重建，双向校验 0 错，题数不变，已备份。 (12/02)
- **T4** [done] 设计并实现 gamify 风格的 UI：/game 页面，三个传送门分别对应 HA、MO、IP（IP 暂未开放），后续链 — 新增 /game 传送门页：HUD + HA/MO/IP 三门 + START，隔离 CSS，IP 锁定不可入，Playwright 验证通过。 (12/02)
- **T5** [done] 给 /game 的传送门加更多动效、层次感与立体（3D）效果。 — 传送门立体化：透视倾斜、双层光斑、三层环+粒子、厚度分层、四角括号、地面倒影；隔离与 reduced-motion 均已验证。 (12/02)
- **T6** [done] 去掉传送门内部的符号；hover 时内圈逐渐灌色 + 光圈旋转；点击时快速播放该效果后再执行动作（动作暂未定）。 — 去掉环心符号，改为 hover 灌色 + 光圈加速，点击先快放 420ms 再执行；reduced-motion 直通。 (12/02)
- **T7** [done] 把 /game 做成闯关地图：点传送门后颜色冲出填满屏幕，URL 加 #HA / #MO 并加载对应关卡树；节点用石台 (12/02)
- **T8** [done] /game 改造为后端返回页面：删除 /game 与 /admin/game 的前端文件（game.html、game. (12/05)
