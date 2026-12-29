export type Cs408SubjectId = 'co' | 'cn' | 'os' | 'ds' | 'cc';

export type Cs408LabId =
  | 'logic-gates'
  | 'alu-ieee754'
  | 'asm-cpu'
  | 'cache-sim'
  | 'net-mini-internet'
  | 'net-link'
  | 'net-routing'
  | 'net-tcp'
  | 'net-capture'
  | 'os-process'
  | 'os-memory'
  | 'ds-structures'
  | 'compiler-vm';

export interface Cs408LabMeta {
  id: Cs408LabId;
  subject: Cs408SubjectId;
  title: string;
  shortTitle: string;
  subtitle: string;
  phase: 'P1' | 'P2' | 'P3' | 'P4';
  ready: boolean;
}

export const CS408_SUBJECTS: ReadonlyArray<{
  id: Cs408SubjectId;
  code: string;
  label: string;
  readyCount: number;
}> = [
  { id: 'co', code: 'CO', label: '组成原理', readyCount: 4 },
  { id: 'cn', code: 'CN', label: '计算机网络', readyCount: 5 },
  { id: 'os', code: 'OS', label: '操作系统', readyCount: 2 },
  { id: 'ds', code: 'DS', label: '数据结构', readyCount: 1 },
  { id: 'cc', code: 'CC', label: '编译/全栈', readyCount: 1 },
];

export const CS408_LABS: ReadonlyArray<Cs408LabMeta> = [
  {
    id: 'logic-gates',
    subject: 'co',
    title: '数字逻辑门与时序电路',
    shortTitle: '逻辑门电路',
    subtitle: '拖拽逻辑门连线、电平实时传播、自动真值表、全加器与 D 触发器',
    phase: 'P1',
    ready: true,
  },
  {
    id: 'alu-ieee754',
    subject: 'co',
    title: 'ALU 补码运算 & IEEE 754',
    shortTitle: 'ALU / 浮点',
    subtitle: '原反补移码、双符号溢出标志、Booth 乘法、32 位浮点解剖与对阶舍入',
    phase: 'P1',
    ready: true,
  },
  {
    id: 'asm-cpu',
    subject: 'co',
    title: '汇编执行机 & 5 级流水线 CPU',
    shortTitle: '汇编 & CPU',
    subtitle:
      'RV32I 汇编与 x86 对照、32 位机器码拆解、单周期通路与流水线冒险仿真',
    phase: 'P1',
    ready: true,
  },
  {
    id: 'cache-sim',
    subject: 'co',
    title: 'Cache 存储层次模拟器',
    shortTitle: 'Cache 映射',
    subtitle: '直接/组相联/全相联地址切分、LRU/FIFO 替换、写回脏位与命中率统计',
    phase: 'P1',
    ready: true,
  },
  {
    id: 'net-mini-internet',
    subject: 'cn',
    title: 'Rust 微型互联网沙盒 & 真实字节协议栈',
    shortTitle: '微型互联网',
    subtitle:
      '拖拽 PC/交换机/路由器/NAT/Web/DNS/Echo 拓扑，虚拟终端真实运行 ping/traceroute/curl/dhcp，逐帧回放并一键送入 PCAP 抓包台',
    phase: 'P2',
    ready: true,
  },
  {
    id: 'net-link',
    subject: 'cn',
    title: '物理编码 / CRC & 滑动窗口 (GBN/SR)',
    shortTitle: '编码 & 滑动窗口',
    subtitle: '曼彻斯特波形、CRC 模 2 校验翻位验错、停等/GBN/SR 可点包注入丢包',
    phase: 'P2',
    ready: true,
  },
  {
    id: 'net-routing',
    subject: 'cn',
    title: 'CIDR / IPv4 分片 & RIP / OSPF 拓扑',
    shortTitle: 'IP & 动态路由',
    subtitle:
      '最长前缀匹配、IPv4 分片偏移、可断链拓扑演练 RIP 距离向量与 OSPF SPF 树',
    phase: 'P2',
    ready: true,
  },
  {
    id: 'net-tcp',
    subject: 'cn',
    title: 'TCP 握手 / 拥塞控制 & 五层封包剥壳',
    shortTitle: 'TCP & 全栈封装',
    subtitle:
      'Reno vs Tahoe 拥塞窗口故障注入曲线、三次握手/四次挥手与五层帧头解剖',
    phase: 'P2',
    ready: true,
  },
  {
    id: 'net-capture',
    subject: 'cn',
    title: '开源抓包 (Wireshark / tcpdump) & PCAP 协议解剖',
    shortTitle: '开源抓包 (PCAP)',
    subtitle:
      '桥接本机 Wireshark tshark/dumpcap/tcpdump 实时抓包，支持 .pcap/.pcapng 导入导出、Wireshark 显示过滤与 Hex/ASCII 逐字节联动',
    phase: 'P2',
    ready: true,
  },
  {
    id: 'os-process',
    subject: 'os',
    title: 'CPU 调度 / PV 信号量 & 银行家算法',
    shortTitle: '调度 / PV / 银行家',
    subtitle:
      'FCFS/SJF/SRTF/RR 甘特图、手动线程交错复现竞态死锁、银行家安全性推演',
    phase: 'P3',
    ready: true,
  },
  {
    id: 'os-memory',
    subject: 'os',
    title: '页面置换 / 磁盘调度 & Unix inode',
    shortTitle: '置换 / 磁盘 / inode',
    subtitle:
      'OPT/FIFO(Belady异常)/LRU/Clock 转盘、SCAN/C-SCAN 磁头轨迹与混合索引',
    phase: 'P3',
    ready: true,
  },
  {
    id: 'ds-structures',
    subject: 'ds',
    title: '树 / KMP / 哈希 & 图算法交互沙盒',
    shortTitle: '树 / 串 / 哈希 / 图',
    subtitle:
      'AVL/红黑树旋转变色、B 树分裂、KMP nextval、哈希探测 ASL 与 Dijkstra/AOE',
    phase: 'P4',
    ready: true,
  },
  {
    id: 'compiler-vm',
    subject: 'cc',
    title: '全栈编译四联透视 & 栈式虚拟机 (Nand2Tetris)',
    shortTitle: '编译 & 栈式 VM',
    subtitle:
      '高级语言 (Jack) → AST/符号表 → 栈式 VM (调用栈帧 SP/LCL/ARG/THIS/THAT) → Hack 汇编 → 16-bit 机器码四栏联动',
    phase: 'P4',
    ready: true,
  },
];

export const SEAMIND_OPEN_CS408_LAB_EVENT = 'seamind:open-cs408-lab';

export interface OpenCs408LabEventDetail {
  labId?: Cs408LabId;
  subject?: Cs408SubjectId;
  payload?: Record<string, unknown>;
}

export function requestOpenCs408Lab(detail: OpenCs408LabEventDetail = {}) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<OpenCs408LabEventDetail>(SEAMIND_OPEN_CS408_LAB_EVENT, {
      detail,
    }),
  );
}
