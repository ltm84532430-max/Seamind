use std::collections::{HashMap, VecDeque};

use crate::topology::{NetNode, SatEntryView};
use crate::wire::{format_mac, EthFrame, BROADCAST_MAC};

const DEFAULT_SAT_AGING_US: u64 = 300_000_000; // 300s
const LOOP_SUPPRESS_WINDOW_US: u64 = 2_000; // 2ms

#[derive(Debug, Clone)]
pub struct SatEntry {
    pub nic_id: String,
    pub learned_at_us: u64,
}

#[derive(Debug, Clone)]
pub struct SwitchState {
    pub sat: HashMap<[u8; 6], SatEntry>,
    pub aging_us: u64,
    seen_frames: VecDeque<(u64, u64)>, // (frame_hash, seen_at_us)
    pub logs: Vec<String>,
}

impl Default for SwitchState {
    fn default() -> Self {
        Self {
            sat: HashMap::new(),
            aging_us: DEFAULT_SAT_AGING_US,
            seen_frames: VecDeque::new(),
            logs: Vec::new(),
        }
    }
}

fn fnv1a_hash(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

impl SwitchState {
    pub fn evict_expired(&mut self, now_us: u64) {
        let aging = self.aging_us;
        self.sat
            .retain(|_, entry| now_us.saturating_sub(entry.learned_at_us) <= aging);
    }

    pub fn sat_views(&self) -> Vec<SatEntryView> {
        let mut out: Vec<SatEntryView> = self
            .sat
            .iter()
            .map(|(&mac, entry)| SatEntryView {
                mac: format_mac(mac),
                nic_id: entry.nic_id.clone(),
                learned_at_ms: entry.learned_at_us / 1000,
            })
            .collect();
        out.sort_by(|a, b| a.mac.cmp(&b.mac));
        out
    }

    /// Processes an incoming Ethernet II frame on `in_nic_id`, updating the SAT and returning
    /// `(out_nic_id, frame_bytes)` pairs to transmit.
    pub fn forward_frame(
        &mut self,
        node: &NetNode,
        in_nic_id: &str,
        raw: &[u8],
        now_us: u64,
    ) -> Vec<(String, Vec<u8>)> {
        self.evict_expired(now_us);

        let Some(eth) = EthFrame::decode(raw) else {
            return Vec::new();
        };

        // L2 loop suppression (prevents broadcast storm infinite loop in bridged rings)
        let h = fnv1a_hash(raw);
        while let Some(&(_, ts)) = self.seen_frames.front() {
            if now_us.saturating_sub(ts) > LOOP_SUPPRESS_WINDOW_US {
                self.seen_frames.pop_front();
            } else {
                break;
            }
        }
        if self.seen_frames.iter().any(|&(sh, _)| sh == h) {
            self.push_log(format!(
                "[{}ms] 检测到环路重复帧 ({} -> {}), 已抑制",
                now_us / 1000,
                format_mac(eth.src_mac),
                format_mac(eth.dst_mac)
            ));
            return Vec::new();
        }
        self.seen_frames.push_back((h, now_us));

        // 1. Source MAC Learning (SAT)
        if eth.src_mac != BROADCAST_MAC {
            let is_new = self
                .sat
                .get(&eth.src_mac)
                .map(|e| e.nic_id != in_nic_id)
                .unwrap_or(true);
            self.sat.insert(
                eth.src_mac,
                SatEntry {
                    nic_id: in_nic_id.to_string(),
                    learned_at_us: now_us,
                },
            );
            if is_new {
                self.push_log(format!(
                    "[{}ms] SAT 自学习: {} -> 端口 {}",
                    now_us / 1000,
                    format_mac(eth.src_mac),
                    in_nic_id
                ));
            }
        }

        // 2. Forwarding decision: Broadcast / Unknown Unicast -> Flood; Known Unicast -> Direct port
        if eth.dst_mac == BROADCAST_MAC {
            return node
                .nics
                .iter()
                .filter(|nic| nic.id != in_nic_id)
                .map(|nic| (nic.id.clone(), raw.to_vec()))
                .collect();
        }

        if let Some(target) = self.sat.get(&eth.dst_mac) {
            if target.nic_id == in_nic_id {
                // Same segment: filter (do not bounce back)
                return Vec::new();
            }
            return vec![(target.nic_id.clone(), raw.to_vec())];
        }

        // Unknown unicast: flood all other ports
        self.push_log(format!(
            "[{}ms] 未知目的 MAC {}, 向除 {} 外的全部端口泛洪",
            now_us / 1000,
            format_mac(eth.dst_mac),
            in_nic_id
        ));
        node.nics
            .iter()
            .filter(|nic| nic.id != in_nic_id)
            .map(|nic| (nic.id.clone(), raw.to_vec()))
            .collect()
    }

    fn push_log(&mut self, msg: String) {
        if self.logs.len() >= 80 {
            self.logs.remove(0);
        }
        self.logs.push(msg);
    }
}
