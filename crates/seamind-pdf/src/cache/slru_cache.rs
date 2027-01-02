//! Scan-Resistant Byte-Weighted Segmented LRU (SLRU) Cache.
//!
//! Algorithm design:
//! Standard LRU suffers from "scan pollution": scrolling quickly through 100 sidebar thumbnails
//! evicts the user's hot full-resolution reading spread from RAM.
//!
//! This implementation partitions the byte budget into two linked segments backed by a
//! flat Vec arena (zero `unsafe`, O(1) lookup, O(1) promotion, O(1) eviction):
//! - **Probationary segment (25% of budget)**: receives normal/prefetch first-time renders.
//! - **Protected segment (75% of budget)**: receives second hits AND `Priority::Critical/High`
//!   active-viewport renders. When Protected overflows its budget, its LRU tail is *demoted*
//!   back to the head of Probationary rather than dropped outright, giving recently hot pages
//!   a second chance before eviction.

use std::collections::HashMap;
use std::hash::Hash;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Segment {
    Probationary,
    Protected,
}

struct Node<K, V> {
    key: K,
    value: V,
    weight: usize,
    segment: Segment,
    prev: Option<usize>,
    next: Option<usize>,
}

#[derive(Default)]
struct LinkedSegment {
    head: Option<usize>,
    tail: Option<usize>,
    bytes: usize,
    len: usize,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SlruStats {
    pub total_entries: usize,
    pub protected_entries: usize,
    pub probationary_entries: usize,
    pub total_bytes: usize,
    pub budget_bytes: usize,
    pub hits: u64,
    pub misses: u64,
    pub evictions: u64,
}

pub struct SegmentedByteLruCache<K, V> {
    budget_bytes: usize,
    protected_budget_bytes: usize,
    map: HashMap<K, usize>,
    arena: Vec<Option<Node<K, V>>>,
    free_slots: Vec<usize>,
    probationary: LinkedSegment,
    protected: LinkedSegment,
    hits: u64,
    misses: u64,
    evictions: u64,
}

impl<K: Eq + Hash + Clone, V> SegmentedByteLruCache<K, V> {
    pub fn new(budget_bytes: usize) -> Self {
        let budget = budget_bytes.max(1024);
        let protected_budget = (budget * 3) / 4;
        Self {
            budget_bytes: budget,
            protected_budget_bytes: protected_budget.max(512),
            map: HashMap::new(),
            arena: Vec::new(),
            free_slots: Vec::new(),
            probationary: LinkedSegment::default(),
            protected: LinkedSegment::default(),
            hits: 0,
            misses: 0,
            evictions: 0,
        }
    }

    pub fn budget_bytes(&self) -> usize {
        self.budget_bytes
    }

    pub fn stats(&self) -> SlruStats {
        SlruStats {
            total_entries: self.map.len(),
            protected_entries: self.protected.len,
            probationary_entries: self.probationary.len,
            total_bytes: self.probationary.bytes + self.protected.bytes,
            budget_bytes: self.budget_bytes,
            hits: self.hits,
            misses: self.misses,
            evictions: self.evictions,
        }
    }

    /// Looks up `key`, promoting probationary hits into the protected segment.
    pub fn get(&mut self, key: &K) -> Option<&V> {
        let Some(&idx) = self.map.get(key) else {
            self.misses += 1;
            return None;
        };
        self.hits += 1;
        let segment = self.arena[idx].as_ref().expect("valid arena slot").segment;
        match segment {
            Segment::Probationary => {
                self.detach(idx);
                if let Some(node) = self.arena[idx].as_mut() {
                    node.segment = Segment::Protected;
                }
                self.attach_head(idx, Segment::Protected);
                self.enforce_protected_cap();
            }
            Segment::Protected => {
                self.detach(idx);
                self.attach_head(idx, Segment::Protected);
            }
        }
        self.arena[idx].as_ref().map(|n| &n.value)
    }

    /// Inserts or replaces an entry. Set `promote_immediately = true` for active viewport pages
    /// so thumbnail sweeps in the probationary segment cannot evict them.
    pub fn insert(&mut self, key: K, value: V, weight: usize, promote_immediately: bool) {
        let weight = weight.max(1);
        if weight > self.budget_bytes {
            // Item larger than the entire cache budget: remove stale key if present and skip caching.
            self.remove(&key);
            return;
        }

        if let Some(&existing_idx) = self.map.get(&key) {
            self.detach(existing_idx);
            let target_seg = if promote_immediately {
                Segment::Protected
            } else {
                self.arena[existing_idx]
                    .as_ref()
                    .map(|n| n.segment)
                    .unwrap_or(Segment::Probationary)
            };
            if let Some(node) = self.arena[existing_idx].as_mut() {
                node.value = value;
                node.weight = weight;
                node.segment = target_seg;
            }
            self.attach_head(existing_idx, target_seg);
            self.enforce_protected_cap();
            self.enforce_total_cap();
            return;
        }

        let target_seg = if promote_immediately && weight <= self.protected_budget_bytes {
            Segment::Protected
        } else {
            Segment::Probationary
        };

        let idx = self.alloc_slot(Node {
            key: key.clone(),
            value,
            weight,
            segment: target_seg,
            prev: None,
            next: None,
        });
        self.map.insert(key, idx);
        self.attach_head(idx, target_seg);
        self.enforce_protected_cap();
        self.enforce_total_cap();
    }

    pub fn remove(&mut self, key: &K) -> Option<V> {
        let idx = self.map.remove(key)?;
        self.detach(idx);
        let node = self.arena[idx].take();
        self.free_slots.push(idx);
        node.map(|n| n.value)
    }

    /// Removes all entries matching `predicate` (e.g. when a document is closed or deleted).
    pub fn retain<F: Fn(&K) -> bool>(&mut self, predicate: F) -> usize {
        let to_remove: Vec<K> = self
            .map
            .keys()
            .filter(|k| !predicate(k))
            .cloned()
            .collect();
        let removed = to_remove.len();
        for key in to_remove {
            self.remove(&key);
        }
        removed
    }

    pub fn clear(&mut self) {
        self.map.clear();
        self.arena.clear();
        self.free_slots.clear();
        self.probationary = LinkedSegment::default();
        self.protected = LinkedSegment::default();
    }

    fn alloc_slot(&mut self, node: Node<K, V>) -> usize {
        if let Some(slot) = self.free_slots.pop() {
            self.arena[slot] = Some(node);
            slot
        } else {
            let slot = self.arena.len();
            self.arena.push(Some(node));
            slot
        }
    }

    fn segment_mut(&mut self, seg: Segment) -> &mut LinkedSegment {
        match seg {
            Segment::Probationary => &mut self.probationary,
            Segment::Protected => &mut self.protected,
        }
    }

    fn attach_head(&mut self, idx: usize, seg: Segment) {
        let weight = self.arena[idx].as_ref().expect("slot").weight;
        let old_head = self.segment_mut(seg).head;

        if let Some(node) = self.arena[idx].as_mut() {
            node.prev = None;
            node.next = old_head;
            node.segment = seg;
        }
        if let Some(h) = old_head {
            if let Some(head_node) = self.arena[h].as_mut() {
                head_node.prev = Some(idx);
            }
        }
        let list = self.segment_mut(seg);
        list.head = Some(idx);
        if list.tail.is_none() {
            list.tail = Some(idx);
        }
        list.bytes += weight;
        list.len += 1;
    }

    fn detach(&mut self, idx: usize) {
        let (prev, next, weight, seg) = {
            let node = self.arena[idx].as_ref().expect("slot");
            (node.prev, node.next, node.weight, node.segment)
        };
        if let Some(p) = prev {
            if let Some(pn) = self.arena[p].as_mut() {
                pn.next = next;
            }
        }
        if let Some(n) = next {
            if let Some(nn) = self.arena[n].as_mut() {
                nn.prev = prev;
            }
        }
        let list = self.segment_mut(seg);
        if list.head == Some(idx) {
            list.head = next;
        }
        if list.tail == Some(idx) {
            list.tail = prev;
        }
        list.bytes = list.bytes.saturating_sub(weight);
        list.len = list.len.saturating_sub(1);

        if let Some(node) = self.arena[idx].as_mut() {
            node.prev = None;
            node.next = None;
        }
    }

    fn enforce_protected_cap(&mut self) {
        while self.protected.bytes > self.protected_budget_bytes {
            let Some(tail_idx) = self.protected.tail else {
                break;
            };
            // Demote LRU protected entry to the MRU head of probationary (second chance).
            self.detach(tail_idx);
            self.attach_head(tail_idx, Segment::Probationary);
        }
    }

    fn enforce_total_cap(&mut self) {
        while self.probationary.bytes + self.protected.bytes > self.budget_bytes {
            if let Some(victim_idx) = self.probationary.tail {
                self.evict_slot(victim_idx);
            } else if let Some(victim_idx) = self.protected.tail {
                self.evict_slot(victim_idx);
            } else {
                break;
            }
        }
    }

    fn evict_slot(&mut self, idx: usize) {
        self.detach(idx);
        if let Some(node) = self.arena[idx].take() {
            self.map.remove(&node.key);
            self.evictions += 1;
        }
        self.free_slots.push(idx);
    }
}
