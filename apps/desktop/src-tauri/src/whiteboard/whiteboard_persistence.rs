use serde_json::Value;
use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;
use uuid::Uuid;

/// Reject malformed scenes before touching either the file or its SQLite index.
pub fn validate_scene(raw: &str, expected_id: &str) -> Result<(i64, i64, i64), String> {
    let value: Value = serde_json::from_str(raw).map_err(|e| format!("白板 JSON 无效：{e}"))?;
    let version = value["version"].as_u64();
    if !matches!(version, Some(1 | 2)) || value["id"].as_str() != Some(expected_id) {
        return Err("白板版本或标识不匹配，原文件未被修改".into());
    }
    validate_canvas(&value, version == Some(2), &mut HashSet::new())
}

fn validate_canvas<'a>(
    value: &'a Value,
    hierarchical: bool,
    all_ids: &mut HashSet<&'a str>,
) -> Result<(i64, i64, i64), String> {
    let nodes = value["nodes"].as_array().ok_or("白板缺少节点数组")?;
    let edges = value["edges"].as_array().ok_or("白板缺少连线数组")?;
    let strokes = value["strokes"].as_array().ok_or("白板缺少笔迹数组")?;
    let mut ids = HashSet::new();
    for node in nodes {
        let id = node["id"]
            .as_str()
            .filter(|id| !id.is_empty())
            .ok_or("节点标识无效")?;
        if !all_ids.insert(id) {
            return Err("节点标识重复".into());
        }
        ids.insert(id);
        if !matches!(
            node["type"].as_str(),
            Some(
                "note"
                    | "field"
                    | "memo"
                    | "ref"
                    | "group"
                    | "shape"
                    | "text"
                    | "image"
                    | "web"
            )
        ) {
            let kind = node["type"].as_str().unwrap_or("缺失或非字符串");
            return Err(format!("节点 {id} 的类型不受支持：{kind}"));
        }
        if !node["title"].is_string() {
            return Err(format!("节点 {id} 的标题必须是字符串"));
        }
        if node.get("markdown").is_some_and(|text| !text.is_string()) {
            return Err("节点正文无效".into());
        }
        for key in ["autoSize", "collapsed", "locked", "reverseLine"] {
            if node.get(key).is_some_and(|value| !value.is_boolean()) {
                return Err("节点尺寸或折叠状态无效".into());
            }
        }
        if node["type"] == "shape"
            && !matches!(
                node["shape"].as_str(),
                Some("rectangle" | "diamond" | "ellipse" | "line")
            )
        {
            return Err(format!("节点 {id} 的图形类型无效"));
        }
        if node["type"] == "image" && !node["imageData"].as_str().is_some_and(valid_image) {
            return Err(format!("节点 {id} 的本地图片无效"));
        }
        if node["type"] == "web" {
            let url = node.get("url").map_or(Some(""), |url| url.as_str());
            if !url.is_some_and(|url| {
                url.is_empty() || url.starts_with("http://") || url.starts_with("https://")
            }) {
                return Err(format!("节点 {id} 的网页地址无效"));
            }
        }
        if let Some(fields) = node.get("fields") {
            let fields = fields.as_array().ok_or("节点字段必须为数组")?;
            if fields.iter().any(|field| {
                ["id", "key", "value"]
                    .iter()
                    .any(|key| !field[key].is_string())
            }) {
                return Err("节点字段内容无效".into());
            }
        }
        for key in ["x", "y", "width", "height"] {
            let n = node[key]
                .as_f64()
                .filter(|n| n.is_finite())
                .ok_or("节点几何数据无效")?;
            if (key == "width" || key == "height") && n <= 0.0 {
                return Err("节点尺寸必须大于零".into());
            }
        }
    }
    let frame_ids: HashSet<_> = nodes
        .iter()
        .filter(|node| node["type"] == "group")
        .filter_map(|node| node["id"].as_str())
        .collect();
    for node in nodes {
        if let Some(child) = node.get("childCanvas") {
            if !hierarchical {
                return Err("白板版本不支持子画布".into());
            }
            validate_canvas(child, hierarchical, all_ids)?;
            if let Some(entry) = child.get("entryNodeId") {
                if !entry.as_str().is_some_and(|id| {
                    child["nodes"].as_array().is_some_and(|nodes| {
                        nodes
                            .iter()
                            .any(|n| n["id"] == id && n.get("childCanvas").is_none())
                    })
                }) {
                    return Err("子画布的入口节点无效".into());
                }
            }
        }
        if let Some(members) = node.get("memberIds") {
            if node["type"] != "group"
                || !members.as_array().is_some_and(|members| {
                    members.iter().all(|member| {
                        member
                            .as_str()
                            .is_some_and(|id| ids.contains(id) && !frame_ids.contains(id))
                    })
                })
            {
                return Err("画框成员无效".into());
            }
        }
    }
    let mut edge_ids = HashSet::new();
    for edge in edges {
        if edge.get("mindmap").is_some_and(|value| !value.is_boolean()) {
            return Err("导图分支类型无效".into());
        }
        if edge.get("bends").is_some_and(|bends| {
            !bends
                .as_array()
                .is_some_and(|points| points.iter().all(valid_point))
        }) {
            return Err("连线折点无效".into());
        }
        let id = edge["id"]
            .as_str()
            .filter(|id| !id.is_empty())
            .ok_or("连线标识无效")?;
        if !edge_ids.insert(id)
            || !ids.contains(edge["fromNode"].as_str().unwrap_or(""))
            || !ids.contains(edge["toNode"].as_str().unwrap_or(""))
        {
            return Err("连线标识重复或引用了不存在的节点".into());
        }
        if !edge["label"].is_string()
            || !matches!(
                edge["fromSide"].as_str(),
                Some("top" | "right" | "bottom" | "left")
            )
            || !matches!(
                edge["toSide"].as_str(),
                Some("top" | "right" | "bottom" | "left")
            )
            || !matches!(
                edge["style"].as_str(),
                Some("curved" | "orthogonal" | "straight")
            )
        {
            return Err("连线端口或样式无效".into());
        }
    }
    for stroke in strokes {
        if !stroke["id"].is_string()
            || !stroke["color"].is_string()
            || !stroke["width"]
                .as_f64()
                .is_some_and(|n| n.is_finite() && n > 0.0)
            || !stroke["opacity"]
                .as_f64()
                .is_some_and(|n| n.is_finite() && (0.0..=1.0).contains(&n))
        {
            return Err("笔迹样式无效".into());
        }
        let points = stroke["points"].as_array().ok_or("笔迹坐标无效")?;
        for point in points {
            for key in ["x", "y"] {
                point[key]
                    .as_f64()
                    .filter(|n| n.is_finite())
                    .ok_or("笔迹包含无效坐标")?;
            }
        }
    }
    Ok((nodes.len() as i64, edges.len() as i64, strokes.len() as i64))
}

fn valid_point(point: &Value) -> bool {
    ["x", "y"]
        .iter()
        .all(|key| point[*key].as_f64().is_some_and(f64::is_finite))
}

fn valid_image(data: &str) -> bool {
    let Some((prefix, encoded)) = data.split_once(',') else {
        return false;
    };
    matches!(
        prefix,
        "data:image/png;base64" | "data:image/jpeg;base64" | "data:image/webp;base64"
    ) && !encoded.is_empty()
        && data.len() <= 4 * (8_usize * 1024 * 1024).div_ceil(3) + 32
        && encoded
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/' | b'='))
}

/// Write and sync a sibling temporary file, then replace the destination.
/// Never truncate the last complete board when a write fails.
pub fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("白板路径无效")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let temp = parent.join(format!(".whiteboard-{}.pending", Uuid::new_v4().simple()));
    let result = (|| -> std::io::Result<()> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, path)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result.map_err(|e| format!("原子保存白板失败：{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scene() -> Value {
        serde_json::json!({"version":1,"id":"board","nodes":[{"id":"n","type":"note","title":"N","x":0,"y":0,"width":100,"height":40}],"edges":[],"strokes":[]})
    }

    #[test]
    fn validates_nested_canvas_round_trip_and_local_connector_scope() {
        let mut board = scene();
        board["version"] = 2.into();
        let mut entry = board["nodes"][0].clone();
        entry["id"] = "entry".into();
        let mut step = entry.clone();
        step["id"] = "step".into();
        let mut deep_entry = entry.clone();
        deep_entry["id"] = "deep-entry".into();
        step["childCanvas"] = serde_json::json!({
            "entryNodeId": "deep-entry", "viewport": {"x": 2, "y": 4, "zoom": 1.1},
            "nodes": [deep_entry], "edges": [], "strokes": []
        });
        board["nodes"][0]["childCanvas"] = serde_json::json!({
            "entryNodeId": "entry", "viewport": {"x": 42, "y": 21, "zoom": 1.2},
            "nodes": [entry, step], "strokes": [],
            "edges": [{"id":"edge","fromNode":"entry","fromSide":"right",
                "toNode":"step","toSide":"left","label":"","style":"straight"}]
        });
        let encoded = board.to_string();
        assert_eq!(validate_scene(&encoded, "board").unwrap(), (1, 0, 0));
        let dir = std::env::temp_dir().join(format!("seamind-wb-nested-test-{}", Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("board.smboard");
        atomic_write(&path, encoded.as_bytes()).unwrap();
        let decoded: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(decoded, board);
        fs::remove_file(path).unwrap();
        fs::remove_dir(dir).unwrap();
        board["nodes"][0]["childCanvas"]["edges"][0]["toNode"] = "n".into();
        assert!(validate_scene(&board.to_string(), "board").is_err());
    }

    #[test]
    fn validates_exchange_fixture_and_rejects_dangling_frame_members() {
        let scene = include_str!("../../../test/fixtures/whiteboard-exchange.smboard.json");
        assert_eq!(validate_scene(scene, "board").unwrap(), (5, 1, 1));
        let mut invalid: Value = serde_json::from_str(scene).unwrap();
        invalid["nodes"][0]["memberIds"] = serde_json::json!(["unknown"]);
        assert_eq!(
            validate_scene(&invalid.to_string(), "board").unwrap_err(),
            "画框成员无效"
        );
    }

    #[test]
    fn accepts_embedded_web_nodes_and_rejects_non_http_urls() {
        let mut value = scene();
        value["nodes"][0]["type"] = "web".into();
        value["nodes"][0]["url"] = "https://www.desmos.com/calculator".into();
        assert_eq!(
            validate_scene(&value.to_string(), "board").unwrap(),
            (1, 0, 0)
        );
        value["nodes"][0]["url"] = "javascript:alert(1)".into();
        assert_eq!(
            validate_scene(&value.to_string(), "board").unwrap_err(),
            "节点 n 的网页地址无效"
        );
    }

    #[test]
    fn validates_memo_without_title_text_and_reports_invalid_node_fields() {
        let mut value = scene();
        value["nodes"][0]["type"] = "memo".into();
        value["nodes"][0]["title"] = "".into();
        value["nodes"][0]["markdown"] = "备注正文".into();
        assert_eq!(
            validate_scene(&value.to_string(), "board").unwrap(),
            (1, 0, 0)
        );
        value["nodes"][0]["title"] = Value::Null;
        assert_eq!(
            validate_scene(&value.to_string(), "board").unwrap_err(),
            "节点 n 的标题必须是字符串"
        );
        value["nodes"][0]["type"] = "futureType".into();
        assert_eq!(
            validate_scene(&value.to_string(), "board").unwrap_err(),
            "节点 n 的类型不受支持：futureType"
        );
    }

    #[test]
    fn preserves_mindmap_flags_and_rejects_invalid_states() {
        let mut value = scene();
        value["nodes"][0]["autoSize"] = true.into();
        value["nodes"][0]["collapsed"] = false.into();
        assert!(validate_scene(&value.to_string(), "board").is_ok());
        value["nodes"][0]["collapsed"] = "false".into();
        assert!(validate_scene(&value.to_string(), "board").is_err());
        value["nodes"][0]["collapsed"] = false.into();
        value["edges"] = serde_json::json!([{"id":"e","fromNode":"n","toNode":"n","fromSide":"right","toSide":"left","label":"","style":"curved","mindmap":true}]);
        assert!(validate_scene(&value.to_string(), "board").is_ok());
        value["edges"][0]["mindmap"] = 1.into();
        assert!(validate_scene(&value.to_string(), "board").is_err());
    }

    #[test]
    fn validates_identity_geometry_and_references() {
        assert_eq!(
            validate_scene(&scene().to_string(), "board").unwrap(),
            (1, 0, 0)
        );
        assert!(validate_scene("{", "board").is_err());
        assert!(validate_scene(&scene().to_string(), "other").is_err());
        let mut invalid = scene();
        invalid["nodes"][0]["width"] = serde_json::json!(-1);
        assert!(validate_scene(&invalid.to_string(), "board").is_err());
        let mut invalid = scene();
        invalid["edges"] = serde_json::json!([{"id":"e","fromNode":"n","toNode":"missing"}]);
        assert!(validate_scene(&invalid.to_string(), "board").is_err());
        let mut duplicate = scene();
        duplicate["nodes"]
            .as_array_mut()
            .unwrap()
            .push(scene()["nodes"][0].clone());
        assert!(validate_scene(&duplicate.to_string(), "board").is_err());
    }

    #[test]
    fn atomically_replaces_existing_file_and_cleans_failed_write() {
        let dir = std::env::temp_dir().join(format!("seamind-wb-test-{}", Uuid::new_v4().simple()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("board.json");
        atomic_write(&path, b"previous").unwrap();
        atomic_write(&path, b"latest complete scene").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"latest complete scene");
        assert!(atomic_write(&dir, b"cannot replace directory").is_err());
        assert_eq!(fs::read(&path).unwrap(), b"latest complete scene");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_file(path).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
