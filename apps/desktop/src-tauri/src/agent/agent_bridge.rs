use axum::{
    extract::{DefaultBodyLimit, Json, State as AxumState},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
    Router,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs::OpenOptions,
    io::Write,
    net::TcpListener as StdTcpListener,
    path::PathBuf,
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::oneshot;
use uuid::Uuid;

const MAX_MCP_BODY_BYTES: usize = 512 * 1024;
const MAX_MCP_TOOLS: usize = 96;
const MCP_CALL_TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Default, Clone)]
pub struct AgentBridgeState(Arc<Mutex<BridgeInner>>);

#[derive(Default)]
struct BridgeInner {
    endpoint: Option<String>,
    token: Option<String>,
    tools: Vec<Value>,
    pending: HashMap<String, oneshot::Sender<BridgeResolution>>,
}

#[derive(Clone)]
struct HttpContext {
    app: AppHandle,
    bridge: AgentBridgeState,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CliToolRequest {
    request_id: String,
    name: String,
    arguments: Value,
}

pub struct BridgeResolution {
    pub result: Value,
    pub error: Option<String>,
}

impl AgentBridgeState {
    pub fn start(&self, app: AppHandle) -> Result<(), String> {
        let listener = StdTcpListener::bind(("127.0.0.1", 0))
            .map_err(|_| "无法启动 Seamind 本地 MCP 服务。".to_string())?;
        listener
            .set_nonblocking(true)
            .map_err(|_| "无法配置 Seamind 本地 MCP 服务。".to_string())?;
        let address = listener
            .local_addr()
            .map_err(|_| "无法读取 Seamind 本地 MCP 服务地址。".to_string())?;
        let endpoint = format!("http://{address}/mcp");
        let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        {
            let mut inner = self
                .0
                .lock()
                .map_err(|_| "Seamind MCP 状态不可用。".to_string())?;
            inner.endpoint = Some(endpoint);
            inner.token = Some(token);
        }

        let context = HttpContext {
            app,
            bridge: self.clone(),
        };
        thread::Builder::new()
            .name("seamind-mcp-http".to_string())
            .spawn(move || {
                let runtime = match tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                {
                    Ok(runtime) => runtime,
                    Err(error) => {
                        eprintln!("Seamind MCP runtime could not start: {error}");
                        return;
                    }
                };
                runtime.block_on(async move {
                    let listener = match tokio::net::TcpListener::from_std(listener) {
                        Ok(listener) => listener,
                        Err(error) => {
                            eprintln!("Seamind MCP listener could not start: {error}");
                            return;
                        }
                    };
                    let router = Router::new()
                        .route("/mcp", post(handle_mcp))
                        .layer(DefaultBodyLimit::max(MAX_MCP_BODY_BYTES))
                        .with_state(context);
                    if let Err(error) = axum::serve(listener, router).await {
                        eprintln!("Seamind MCP server stopped: {error}");
                    }
                });
            })
            .map_err(|_| "无法启动 Seamind MCP 服务线程。".to_string())?;
        Ok(())
    }

    pub fn set_tools(&self, tools: Vec<Value>) -> Result<(), String> {
        if tools.len() > MAX_MCP_TOOLS {
            return Err("MCP 工具数量超过上限。".to_string());
        }
        let encoded = serde_json::to_vec(&tools).map_err(|_| "MCP 工具定义无效。".to_string())?;
        if encoded.len() > MAX_MCP_BODY_BYTES {
            return Err("MCP 工具定义超过大小上限。".to_string());
        }
        self.0
            .lock()
            .map_err(|_| "Seamind MCP 状态不可用。".to_string())?
            .tools = tools;
        Ok(())
    }

    fn tools(&self) -> Result<Vec<Value>, String> {
        Ok(self
            .0
            .lock()
            .map_err(|_| "Seamind MCP 状态不可用。".to_string())?
            .tools
            .clone())
    }

    fn credentials(&self) -> Result<(String, String), String> {
        let inner = self
            .0
            .lock()
            .map_err(|_| "Seamind MCP 状态不可用。".to_string())?;
        Ok((
            inner
                .endpoint
                .clone()
                .ok_or_else(|| "Seamind MCP 服务尚未就绪。".to_string())?,
            inner
                .token
                .clone()
                .ok_or_else(|| "Seamind MCP 服务尚未就绪。".to_string())?,
        ))
    }

    fn insert_pending(
        &self,
        id: String,
        sender: oneshot::Sender<BridgeResolution>,
    ) -> Result<(), String> {
        self.0
            .lock()
            .map_err(|_| "Seamind MCP 状态不可用。".to_string())?
            .pending
            .insert(id, sender);
        Ok(())
    }

    fn remove_pending(&self, id: &str) {
        if let Ok(mut inner) = self.0.lock() {
            inner.pending.remove(id);
        }
    }

    pub fn create_cli_session(&self) -> Result<CliMcpSession, String> {
        let (endpoint, token) = self.credentials()?;
        let session_uuid = Uuid::new_v4();
        let path = std::env::temp_dir().join(format!("seamind-mcp-{session_uuid}.json"));
        let config = json!({
            "mcpServers": {
                "seamind": {
                    "type": "http",
                    "url": &endpoint,
                    "headers": { "Authorization": format!("Bearer {token}") }
                }
            }
        });
        let bytes =
            serde_json::to_vec(&config).map_err(|_| "无法生成 CLI MCP 配置。".to_string())?;
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|_| "无法创建 CLI MCP 临时配置。".to_string())?;
        if file.write_all(&bytes).is_err() {
            let _ = std::fs::remove_file(&path);
            return Err("无法写入 CLI MCP 临时配置。".to_string());
        }

        let agy_workspace_dir = std::env::temp_dir().join(format!("seamind-agy-{session_uuid}"));
        if let Err(error) = write_agy_plugin_bundle(&agy_workspace_dir, &endpoint, &token) {
            let _ = std::fs::remove_file(&path);
            let _ = std::fs::remove_dir_all(&agy_workspace_dir);
            return Err(error);
        }

        Ok(CliMcpSession {
            endpoint,
            token,
            config_path: path,
            agy_workspace_dir,
        })
    }
}

pub struct CliMcpSession {
    pub endpoint: String,
    pub token: String,
    pub config_path: PathBuf,
    pub agy_workspace_dir: PathBuf,
}

fn write_agy_plugin_bundle(root: &PathBuf, endpoint: &str, token: &str) -> Result<(), String> {
    let plugin_dir = root.join(".agents").join("plugins").join("seamind");
    let rules_dir = plugin_dir.join("rules");
    std::fs::create_dir_all(&rules_dir).map_err(|_| "无法创建 AGY 临时插件目录。".to_string())?;

    let manifest = json!({
        "name": "seamind-bridge",
        "displayName": "Seamind Bridge",
        "description": "Seamind mindmap, knowledge base, Process Swarm live diagnostics, Data Lab (SQL/CSV/Parquet/Anaconda/R/Notebook), YouTube search, favorites board categorization, and video learning path MCP tools."
    });
    let manifest_bytes =
        serde_json::to_vec_pretty(&manifest).map_err(|_| "无法编码 AGY 插件清单。".to_string())?;
    std::fs::write(plugin_dir.join("plugin.json"), manifest_bytes)
        .map_err(|_| "无法写入 AGY 插件清单。".to_string())?;

    let mcp_config = json!({
        "mcpServers": {
            "seamind": {
                "url": endpoint,
                "serverUrl": endpoint,
                "headers": {
                    "Authorization": format!("Bearer {token}")
                }
            }
        }
    });
    let mcp_bytes = serde_json::to_vec_pretty(&mcp_config)
        .map_err(|_| "无法编码 AGY MCP 配置。".to_string())?;
    std::fs::write(plugin_dir.join("mcp_config.json"), &mcp_bytes)
        .map_err(|_| "无法写入 AGY MCP 配置。".to_string())?;
    // Also place at workspace-level `.agents/mcp_config.json` for direct AGY discovery
    let _ = std::fs::write(root.join(".agents").join("mcp_config.json"), &mcp_bytes);

    // Also write `.gemini/settings.json` so Google Gemini CLI auto-connects to Seamind HTTP MCP
    let gemini_dir = root.join(".gemini");
    if std::fs::create_dir_all(&gemini_dir).is_ok() {
        let gemini_settings = json!({
            "mcpServers": {
                "seamind": {
                    "httpUrl": endpoint,
                    "headers": {
                        "Authorization": format!("Bearer {token}")
                    },
                    "trust": true
                }
            }
        });
        if let Ok(gbytes) = serde_json::to_vec_pretty(&gemini_settings) {
            let _ = std::fs::write(gemini_dir.join("settings.json"), gbytes);
        }
    }

    // Learning-path sizes match LEARNING_PATH_BUDGET in apps/desktop/src/agent/learning-path-budget.ts.
    let rules_md = "# Seamind 桌面端工具调用规范\n\n当前终端运行在 Seamind 桌面应用内，已挂载 `seamind` MCP 服务。只调用 tools/list 里出现的工具；列表随 Seamind 当前工作区变化。\n\n1. **数据分析实验室（SQL / CSV / Parquet / Anaconda Python / R / 实验本）**：\n   - 先调用 `datalab_list_sources` 获取用户当前挂载的本地数据文件（CSV/Parquet/JSON/Excel 路径与字段）、已连接的数据库（SQLite/DuckDB/PostgreSQL/MySQL 表结构）、可用的 Anaconda/Python 与 R 运行环境，以及已保存的实验本列表。\n   - 需要查看当前实验本里正在编辑的代码格、SQL 或表格输出时，调用 `datalab_read_notebook` 读取实时窗口内容（包含每个单元格的 `cellId`、`index`、`groupId`）；不要猜测用户窗口里的内容。\n   - 需要检索数据或输出聚合统计表时，调用 `datalab_inspect_file` 探查字段，调用 `datalab_query_sql` 直接对本地文件或数据库执行 SQL，调用 `code_run_python`（可指定 `condaEnv` 或 `pythonPath`）或 `datalab_run_r` 执行统计/建模代码。\n   - 要原地修改、填写或补全实验本已有代码块或复合分析区块时，优先调用 `datalab_update_cell`；要追加新单元格或嵌套语言分区时调用 `datalab_push_cell`；要执行单格或整块复合分析区块并获取真实输出时调用 `datalab_run_cell`；要删除废格时调用 `datalab_delete_cell`。\n2. **生成或扩展播放器视频学习路径（学术理论 × 工业工程双螺旋准则）**：\n   - 必须分多批次（建议 4–6 次，每次 `limit: 12`）调用 `player_search_youtube` 执行正交搜索，同时覆盖：\n     * **学术理论基座**：MIT / CMU / Stanford / UC Berkeley / ETH / pwn.college / Christof Paar 等名校公开课、形式化模型与经典教材精讲；\n     * **底层工程实现**：内核/编译器/协议栈源码剖析（Kernel internals / Source walkthrough）、GDB / Wireshark / eBPF 调试、经典 Lab 实验与 USENIX / DEF CON / Black Hat / CppCon 顶会实战。\n   - 严禁编造视频链接或编号，严禁只用几分钟的浅层科普短视频敷衍了事。这一轮先提交第一段：**4–6 个知识星域（`kind=\"stage\"`）与 16–28 个节点（`kind=\"video\"` / `\"checkpoint\"`）**。用户确认后再追加更大的星图。本会话硬上限是 10 轮模型推理、12 次工具调用。\n   - 每个节点的 `note` 请以 `【学术基座】` / `【工程实现】` / `【源码剖析】` / `【实验靶场】` 开头，并用顿号「、」列出 3–6 个核心底层术语（供星图自动拆解生成第三级知识卫星点），同时用 `prerequisiteIds` 构建跨星域前置依赖网。\n   - 查看或续写现有路径时，先调用 `learning_path_list` 与 `learning_path_get`，再调用 `learning_path_propose`（`create` / `replace` / `append_nodes`）提交预览弹窗等待用户确认。\n3. **整理播放器收藏视频分类（单主分类看板/网格）**：\n   - 先调用 `favorites_get_board` 获取当前已有分类和全部收藏视频（特别是 `categoryId: null` 的未分类视频）。\n   - 根据视频标题与频道类型，优先复用用户已有分类或按需提议新建精简分类，调用 `favorites_propose_categorization` 提交单主分类归类预览，等待用户在 Seamind 中确认。\n4. **读写思维导图与知识库**：\n   - 使用 `mindmap_get_current`、`library_search`、`library_read_document` 读取上下文，使用 `mindmap_propose_node_edit`、`mindmap_propose_node_branch` 提交导图修改预览。\n5. **电子书阅读与脚注**：\n   - 使用 `epub_get_current_chapter` 读取当前章节正文；如果 nextOffset 不为空，继续按 offset 读取直至结束，不要把部分章节当作全文。\n   - 对当前选区添加脚注时，先读取返回的 selection.cfi，再调用 `epub_propose_footnote` 提交脚注预览，等待用户在阅读器中确认。\n6. **电子书知识库笔记与章节跳转**：\n   - 调用 `knowledge_get_book_note` 或 `knowledge_query_book_galaxy` 只读取笔记与章节结构。\n   - `knowledge_update_book_note`、`knowledge_append_excerpt` 和 `knowledge_sync_reader_chapter` 只提交预览。用户在 Seamind 中确认前，笔记不会写入，阅读位置也不会变化。\n7. **实时进程星图与本机运行态诊断（只读）**：\n   - 当用户询问系统进程、内存/CPU 热点、端口占用、本地 IPC 回环通信或外部网络连接时，先调用 `process_swarm_snapshot` 获取全机/工程/Seamind 实时进程与通道概览。\n   - 要深入解释某个进程（或其父子链、可执行路径、监听端口、本地 IPC 对端、外部连接及安全性评估）时，调用 `process_swarm_inspect`（可传入 `pid` 或 `name`，留空则自动检查进程星图当前选中的进程）。\n   - 这两个工具均为严格只读诊断工具；不要猜测进程路径或端口归属，也不要擅自执行终止进程命令。\n";
    std::fs::write(rules_dir.join("AGENTS.md"), rules_md.as_bytes())
        .map_err(|_| "无法写入 AGY 规则说明。".to_string())?;

    Ok(())
}

impl AgentBridgeState {
    async fn request_tool(
        &self,
        app: &AppHandle,
        name: String,
        arguments: Value,
    ) -> BridgeResolution {
        let request_id = Uuid::new_v4().to_string();
        let (sender, receiver) = oneshot::channel();
        if let Err(error) = self.insert_pending(request_id.clone(), sender) {
            return BridgeResolution {
                result: json!({}),
                error: Some(error),
            };
        }
        if app
            .emit(
                "seamind-cli-tool-request",
                CliToolRequest {
                    request_id: request_id.clone(),
                    name,
                    arguments,
                },
            )
            .is_err()
        {
            self.remove_pending(&request_id);
            return BridgeResolution {
                result: json!({}),
                error: Some("Seamind 界面暂时无法接收 CLI 工具请求。".to_string()),
            };
        }
        match tokio::time::timeout(MCP_CALL_TIMEOUT, receiver).await {
            Ok(Ok(resolution)) => resolution,
            Ok(Err(_)) => {
                self.remove_pending(&request_id);
                BridgeResolution {
                    result: json!({}),
                    error: Some("Seamind 界面已关闭，工具请求没有完成。".to_string()),
                }
            }
            Err(_) => {
                self.remove_pending(&request_id);
                BridgeResolution {
                    result: json!({}),
                    error: Some("等待 Seamind 处理 CLI 工具请求超时。".to_string()),
                }
            }
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentBridgeStatus {
    pub ready: bool,
    pub endpoint: Option<String>,
    pub tool_count: usize,
    pub tool_names: Vec<String>,
}

#[tauri::command]
pub fn agent_bridge_status(state: State<'_, AgentBridgeState>) -> Result<AgentBridgeStatus, String> {
    let inner = state
        .0
        .lock()
        .map_err(|_| "Seamind MCP 状态不可用。".to_string())?;
    let tool_names: Vec<String> = inner
        .tools
        .iter()
        .filter_map(|t| t.get("name").and_then(Value::as_str).map(String::from))
        .collect();
    Ok(AgentBridgeStatus {
        ready: inner.endpoint.is_some() && inner.token.is_some(),
        endpoint: inner.endpoint.clone(),
        tool_count: tool_names.len(),
        tool_names,
    })
}

#[tauri::command]
pub fn agent_bridge_set_tools(
    state: State<'_, AgentBridgeState>,
    tools: Vec<Value>,
) -> Result<(), String> {
    state.set_tools(tools)
}

#[tauri::command]
pub fn agent_bridge_resolve(
    state: State<'_, AgentBridgeState>,
    request_id: String,
    result: Value,
    error: Option<String>,
) -> Result<(), String> {
    let sender = state
        .0
        .lock()
        .map_err(|_| "Seamind MCP 状态不可用。".to_string())?
        .pending
        .remove(&request_id)
        .ok_or_else(|| "MCP 工具请求已结束或超时。".to_string())?;
    let _ = sender.send(BridgeResolution { result, error });
    Ok(())
}

async fn handle_mcp(
    AxumState(context): AxumState<HttpContext>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if body.to_string().len() > MAX_MCP_BODY_BYTES {
        return mcp_error(
            StatusCode::PAYLOAD_TOO_LARGE,
            Value::Null,
            -32600,
            "请求超过大小上限。",
        );
    }
    let expected = match context.bridge.credentials() {
        Ok((_, token)) => format!("Bearer {token}"),
        Err(error) => {
            return mcp_error(StatusCode::SERVICE_UNAVAILABLE, Value::Null, -32603, &error)
        }
    };
    let supplied = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();
    if supplied != expected {
        return mcp_error(
            StatusCode::UNAUTHORIZED,
            Value::Null,
            -32001,
            "MCP 授权失败。",
        );
    }
    if let Some(origin) = headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
    {
        if !origin.starts_with("http://127.0.0.1:") && !origin.starts_with("http://localhost:") {
            return mcp_error(
                StatusCode::FORBIDDEN,
                Value::Null,
                -32002,
                "拒绝非本机 MCP 请求。",
            );
        }
    }

    let id = body.get("id").cloned().unwrap_or(Value::Null);
    let method = body
        .get("method")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if body.get("jsonrpc").and_then(Value::as_str) != Some("2.0") || method.is_empty() {
        return mcp_error(
            StatusCode::BAD_REQUEST,
            id,
            -32600,
            "无效的 JSON-RPC 请求。",
        );
    }
    if method.starts_with("notifications/") && body.get("id").is_none() {
        return StatusCode::ACCEPTED.into_response();
    }

    let result = match method {
        "initialize" => {
            let requested = body
                .pointer("/params/protocolVersion")
                .and_then(Value::as_str)
                .unwrap_or("2025-03-26");
            json!({
                "protocolVersion": requested,
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": { "name": "seamind", "version": "0.1.9" },
                "instructions": "读取、搜索知识库和搜索 YouTube 视频（player_search_youtube）均为只读操作。思维导图修改和播放器学习路径生成（learning_path_propose）会回到 Seamind 应用中弹出预览对话框，等待用户确认后才会应用。生成学习路径时请先用 player_search_youtube 搜索真实视频，切勿编造视频编号。"
            })
        }
        "ping" => json!({}),
        "tools/list" => match context.bridge.tools() {
            Ok(tools) => json!({ "tools": tools }),
            Err(error) => return mcp_error(StatusCode::SERVICE_UNAVAILABLE, id, -32603, &error),
        },
        "tools/call" => {
            let params = body.get("params").cloned().unwrap_or(Value::Null);
            let Some(name) = params.get("name").and_then(Value::as_str) else {
                return mcp_error(StatusCode::BAD_REQUEST, id, -32602, "缺少工具名称。");
            };
            let arguments = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            let resolution = context
                .bridge
                .request_tool(&context.app, name.to_string(), arguments)
                .await;
            match resolution.error {
                Some(error) => {
                    json!({ "content": [{ "type": "text", "text": error }], "isError": true })
                }
                None => resolution.result,
            }
        }
        _ => return mcp_error(StatusCode::OK, id, -32601, "不支持的 MCP 方法。"),
    };

    (
        StatusCode::OK,
        axum::Json(json!({ "jsonrpc": "2.0", "id": id, "result": result })),
    )
        .into_response()
}

fn mcp_error(status: StatusCode, id: Value, code: i64, message: &str) -> Response {
    (
        status,
        axum::Json(json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": code, "message": message }
        })),
    )
        .into_response()
}
