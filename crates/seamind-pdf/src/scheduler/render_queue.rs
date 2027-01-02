//! Single-Flight Request Coalescer & Directional Predictive Prefetch Planner.
//!
//! When multiple UI consumers (e.g. React double-render, 3D Folio page turn, or rapid scroll)
//! request the exact same `(doc, page, width, format, tile)` simultaneously, only the leader
//! thread rasterizes the page while followers block on a lightweight `Condvar` and receive
//! the shared result immediately once completed.

use std::collections::HashMap;
use std::hash::Hash;
use std::sync::{Arc, Condvar, Mutex};

enum FlightSlot<T, E> {
    Running,
    Finished(Result<T, E>),
}

struct FlightState<T, E> {
    slot: Mutex<FlightSlot<T, E>>,
    ready: Condvar,
}

/// Coalesces concurrent identical work items so each unique key executes at most once in flight.
pub struct SingleFlightRegistry<K, T, E> {
    inflight: Mutex<HashMap<K, Arc<FlightState<T, E>>>>,
}

impl<K: Eq + Hash + Clone, T: Clone, E: Clone> Default for SingleFlightRegistry<K, T, E> {
    fn default() -> Self {
        Self::new()
    }
}

impl<K: Eq + Hash + Clone, T: Clone, E: Clone> SingleFlightRegistry<K, T, E> {
    pub fn new() -> Self {
        Self {
            inflight: Mutex::new(HashMap::new()),
        }
    }

    /// Executes `work` if no matching `key` is in flight; otherwise waits for the in-flight leader.
    /// Returns `(result, was_coalesced)`.
    pub fn execute<F>(&self, key: K, work: F) -> (Result<T, E>, bool)
    where
        F: FnOnce() -> Result<T, E>,
    {
        let (state, is_leader) = {
            let mut map = self.inflight.lock().expect("single-flight lock poisoned");
            if let Some(existing) = map.get(&key) {
                (Arc::clone(existing), false)
            } else {
                let created = Arc::new(FlightState {
                    slot: Mutex::new(FlightSlot::Running),
                    ready: Condvar::new(),
                });
                map.insert(key.clone(), Arc::clone(&created));
                (created, true)
            }
        };

        if !is_leader {
            let mut guard = state.slot.lock().expect("flight slot lock poisoned");
            loop {
                match &*guard {
                    FlightSlot::Running => {
                        guard = state.ready.wait(guard).expect("condvar wait poisoned");
                    }
                    FlightSlot::Finished(res) => return (res.clone(), true),
                }
            }
        }

        // Leader executes work with drop-safety in case of panic.
        struct FlightCleanup<'a, K: Eq + Hash + Clone, T: Clone, E: Clone> {
            registry: &'a SingleFlightRegistry<K, T, E>,
            key: K,
            state: Arc<FlightState<T, E>>,
            completed: bool,
        }
        impl<K: Eq + Hash + Clone, T: Clone, E: Clone> Drop for FlightCleanup<'_, K, T, E> {
            fn drop(&mut self) {
                if !self.completed {
                    if let Ok(mut map) = self.registry.inflight.lock() {
                        map.remove(&self.key);
                    }
                    self.state.ready.notify_all();
                }
            }
        }

        let mut cleanup = FlightCleanup {
            registry: self,
            key: key.clone(),
            state: Arc::clone(&state),
            completed: false,
        };

        let result = work();
        {
            let mut guard = state.slot.lock().expect("flight slot lock poisoned");
            *guard = FlightSlot::Finished(result.clone());
        }
        {
            let mut map = self.inflight.lock().expect("single-flight lock poisoned");
            map.remove(&key);
        }
        cleanup.completed = true;
        state.ready.notify_all();
        (result, false)
    }
}

/// Computes an asymmetric directional prefetch sequence based on reading velocity.
///
/// Forward reading (`previous < current`) prioritizes `[cur + 1, cur + 2, cur - 1, cur + 3]`.
/// Backward reading (`previous > current`) prioritizes `[cur - 1, cur - 2, cur + 1, cur - 3]`.
pub struct DirectionalPrefetchPlanner;

impl DirectionalPrefetchPlanner {
    pub fn plan(
        current_page_index: u32,
        previous_page_index: Option<u32>,
        page_count: u32,
        radius: u32,
    ) -> Vec<u32> {
        if page_count == 0 || radius == 0 {
            return Vec::new();
        }
        let cur = current_page_index.min(page_count.saturating_sub(1)) as i64;
        let max_idx = (page_count - 1) as i64;
        let dir: i64 = match previous_page_index {
            Some(prev) if prev > current_page_index => -1,
            _ => 1,
        };

        let mut out = Vec::with_capacity((radius as usize) * 2);
        let push_unique = |list: &mut Vec<u32>, candidate: i64| {
            if candidate >= 0 && candidate <= max_idx && candidate != cur {
                let c = candidate as u32;
                if !list.contains(&c) {
                    list.push(c);
                }
            }
        };

        // Prioritize 2 steps ahead in reading direction, then 1 step behind, then remaining ahead.
        push_unique(&mut out, cur + dir);
        if radius >= 2 {
            push_unique(&mut out, cur + dir * 2);
        }
        push_unique(&mut out, cur - dir);
        for step in 3..=(radius as i64 + 1) {
            push_unique(&mut out, cur + dir * step);
        }
        if radius >= 2 {
            push_unique(&mut out, cur - dir * 2);
        }
        out
    }
}
