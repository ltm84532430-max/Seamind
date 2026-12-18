# 洛杉矶 · 雾港

[五个机位与对照图](00_reference/shots.md) · [布局配置](01_layout/world.json) · [制作工具](../../../tools/scenes/los-angeles) · [运行引擎](../../../apps/desktop/src/terminal/agent/scenes/los-angeles)

## 找到要改的源文件

| 分区 | 编辑对象 |
|---|---|
| 01_layout | 用 Blender 打开 world.blend 检查地标和桥的装配。world.json 决定运行时布局与街区保留地块 |
| 02_environment | terrain.json 控制远山层数、间距、港区随机种子和对岸楼群 |
| 03_architecture | landmarks 下每个地标有独立的源模型。普通楼群由 generate_districts.py 生成地块，运行时由 architecture/blocks.ts 组装 |
| 04_infrastructure | suspension_bridge/bridge_assembly.blend 链接五个子工程。分别编辑 foundation、tower、deck、cables、lighting |
| 05_props/marine | 独立编辑小艇、三种航船、浮标和浮桥。marine.json 定义泊位、浮标锚点、波浪、动力和船舶航线 |
| 05_props/traffic | 独立编辑四类车辆和信号灯。traffic.json 控制车流密度与路径长度。主街用 traffic/queue.ts，远景用 traffic/routes.ts |
| 06_materials | palette.json 定义建模初始材质。运行时根据 Blender 材质名分配玻璃、钢结构和灯光着色器，详见 materials/facade.ts |
| 07_lighting | harbor.json 决定路灯、警示灯和码头间距。调整结构尺寸时也要检查已建模的灯座和主缆位置 |
| 08_vfx | film.json 调整辉光、雨丝、暗角和颗粒强度。天气在 weather/state.ts，机位在 cameras/rig.ts |
| 09_review | 四个非默认机位、[小艇驾驶](09_review/drive.webp)与[无人机](09_review/drone.webp)的实际 WebGL 审片图。默认机位直接复用安装包中的回退图 |
| 11_districts | [city.json](11_districts/city.json) 定义海岸折线、栈桥和道路控制点。道路在 roads/arteries.ts 生成，港区、坡地和步道由 districts/landscape.ts 与 world/port.ts 组装 |

## 观景和驾驶

在无对话的 Agent 页面选「洛杉矶 3D」。默认保持机位。开启动画后可点「巡航」进入 100 秒循环，拖动画面或滚轮缩放即可接管。系统开启减少动态效果时停用巡航。

点「驾驶」临时收起输入区域。用 W / S 或上下键推进、倒航，用 A / D 或左右键转向，空格制动。拖动可环顾，滚轮调整跟随距离。仪表箭头指向最近泊位，航向以北为 0°。船身与泊位近似平行、速度低于 3.6 节、距泊位不足 7.5 米且在浮桥外侧时，等「可停靠」亮起后按 E 辅助系泊。再按 E 或推进键离开。R 回初始泊位，Esc 回观景并恢复草稿。驾驶和巡航状态不跨会话保存。

## 第一人称无人机

在「洛杉矶 3D」点「无人机」，从金融中心上空起飞。沿正北方向飞过主街到达滨水步道，穿过主跨后右转可沿桥前往东侧港区。场景采用约 6 × 6 公里的虚构海湾布局，保留五个原有机位。航图北向朝上，空心圈标记起点。

| 操作 | 效果 |
|---|---|
| W / S、A / D | 水平前后、左右移动，默认 12 米/秒。俯仰只改变构图 |
| Q / E | 下降、上升，默认 8 米/秒 |
| Shift / Ctrl | 水平加速到 35 米/秒、慢飞到 2 米/秒 |
| 点击画面、拖动、滚轮 | 锁定鼠标后转向，也可以直接拖动环顾。滚轮调整视场角 25° 至 90° |
| 空格 / R | 立即悬停、直接回到初始位置和朝向 |
| H / Esc | 显隐仪表、退出并恢复输入草稿 |

- 高度上限为海拔 650 米，离地读数通过向下查询地形、水面和静态结构获得。窗口失焦会悬停。飞行轨迹不跨会话保存。
- 空中避障独立于小艇的航道边界。桥梁和地标使用中等细节的三角网格，楼宇和港区用简化碰撞体，车船按当前位置检测。高速移动使用球体扫掠，接近障碍减速，斜向接触时沿表面滑动。
- 主城划分为 72 个 512 米街区。沿飞行方向预读 3.5 秒，未就绪的街区限制进入。修改道路控制点后运行 `--layout-only` 同步导出街区和清单，检查生成脚本的道路留空范围。

## 动态与物理

- 物理引擎使用本地打包的 Rapier 3D 0.12.0，固定每秒 60 步，每帧最多补 4 步。加载失败时保留观景。切换场景时释放物理世界、渲染目标与模型。
- 船头朝本地 −Z，海平面为 Y=0。小艇六点浮力和水面使用同一组三个波分量。航船沿样条行驶，前方有障碍时降速。船体和码头采用简化碰撞体，浮标使用带锚定力的动态刚体。
- 修改船体尺寸时同步检查 simulation/physics.ts 的碰撞体及浮力采样点、marine/navigation.ts 的船长船宽、marine/fleet.ts 的尾迹发射位置。泊位坐标取船体中心，浮桥在西侧 3.6 米处。
- 主街车辆按车道计算车头间距、路口相位和湿滑减速，车身与车灯共享位置。调整车型长度时同步 traffic/queue.ts。其余街道与桥面保留 GPU 简化车流。
- 天气共用雾密度、降雨、湿度和环境亮度，积水消退慢于降雨。高画质巡航使用深度景深，驾驶时关闭。巡航路径在 cameras/director.ts，预设视角在 cameras/rig.ts。
- 单独精修船只可用 `--asset launch`。放在 05_props 下的 .blend 为建模源文件，应用只读取离线清单与导出资产。

## 精修单个模型

1. 打开子工程，例如 `04_infrastructure/suspension_bridge/tower/tower.blend`，在原有同名集合内编辑。保持局部原点、米制单位和材质名。桥梁原点在主跨中心水面，地标在地块中心地面。Blender 的 X、Y、Z 分别对应东、北、上，导出为 glTF 后对应 X、-Z、Y。
2. 桥塔外轮廓等基础对象的自定义属性 `detail` 为 0，中景结构为 1，近景板缝和附件为 2。未指定时按 0 处理。三个等级都是累加导出。
3. 保存后在仓库根目录执行单资产导出。工具读取现有 .blend，自动更新 GLB 和资源校验表。只改灯光或材质参数时，可跳过几何导出。
4. 在审片图及桌面 Agent 中检查剪影、窗灯、反射与缩放切换。不要手工修改 public 下的 GLB 或街区文件。

## 构建与检查

工具使用 Blender 5.3、Node 22、gltfpack 1.3.0 和 Playwright 1.60.0。以下命令把工具依赖放在仓库外。Windows 审片使用 Edge。

```powershell
$cache = Join-Path $env:LOCALAPPDATA 'SeamindSceneTools'
npm.cmd install --prefix $cache gltfpack@1.3.0 playwright@1.60.0
$env:Path = "$cache\node_modules\.bin;$env:Path"
$env:NODE_PATH = "$cache\node_modules"
$blender = 'C:\Program Files (x86)\Steam\steamapps\common\Blender\blender.exe'
$build = 'tools/scenes/los-angeles/build.py'
& $blender -b --factory-startup --python-exit-code 1 -P $build -- --asset tower
```

- 全部重导出时去掉 `--asset tower`。只更新参数与基础街区用 `--layout-only`。首次建立缺少的源文件用 `--seed`，已有模型保持原样。
- 源工程用相对路径链接。world.blend 用于检查核心装配，程序化城市与动态效果在运行时合成。移动地标时同步修改 world.json 与 Blender 实例。调整生成脚本不会改写已经精修的源模型。
- 预览时启动桌面 Vite 开发服务器。审片默认读取本机 1420 端口，也可设置 LA_PORT。先完成资源导出，再生成审片图，最后刷新清单。

```powershell
node tools/scenes/los-angeles/review.mjs
& $blender -b --factory-startup --python-exit-code 1 -P $build -- --layout-only
corepack pnpm@9.15.9 --filter @markmap/desktop exec vitest run test/harbor-flight.test.ts test/harbor-physics.test.ts test/seamind-los-angeles.test.ts test/seamind-rio-3d.test.ts test/seamind-ascii-world.test.ts test/seamind-dither-engine.test.ts
```

安装 FFmpeg 并将其加入 PATH 后，可用 `node tools/scenes/los-angeles/review.mjs --flight` 复现主街、桥底、桥塔、港区与高空回望的航线。输出 `output/playwright/harbor-flight.mp4` 为 1280 × 832、24 帧/秒，150 秒模拟时间压缩至约 47 秒。录制采用固定步长，不用于衡量交互帧率。

审片按同一时间点渲染，实际视口为 1680 × 1092。运行包可脱机加载。街区由固定种子和地块坐标确定，手工建筑的保留地块不会被程序建筑覆盖。
