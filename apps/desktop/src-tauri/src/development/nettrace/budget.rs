//! Fair shared PPS rate-limit budget across all active network monitors.

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const DEFAULT_PPS: u32 = 50;
pub const MIN_PPS: u32 = 25;
pub const MAX_PPS: u32 = 200;

const WINDOW: Duration = Duration::from_secs(5);
const SKIPPED_FOR: Duration = Duration::from_secs(10);

pub struct ProbeBudget {
    pps: AtomicU32,
    shares: AtomicU32,
    state: Mutex<BudgetState>,
}

struct BudgetState {
    epoch: Instant,
    sent: Vec<(Instant, u32)>,
    skipped_at: Option<Instant>,
}

impl ProbeBudget {
    pub fn new(pps: u32) -> Arc<Self> {
        Arc::new(Self {
            pps: AtomicU32::new(pps.clamp(MIN_PPS, MAX_PPS)),
            shares: AtomicU32::new(0),
            state: Mutex::new(BudgetState {
                epoch: Instant::now(),
                sent: Vec::new(),
                skipped_at: None,
            }),
        })
    }

    pub fn pps(&self) -> u32 {
        self.pps.load(Ordering::Relaxed)
    }

    pub fn set_pps(&self, pps: u32) {
        self.pps
            .store(pps.clamp(MIN_PPS, MAX_PPS), Ordering::Relaxed);
    }

    pub fn share(self: &Arc<Self>) -> BudgetShare {
        self.shares.fetch_add(1, Ordering::Relaxed);
        BudgetShare {
            budget: Arc::clone(self),
            inner: Mutex::new(ShareState {
                tokens: 0.0,
                last: Instant::now(),
            }),
        }
    }

    pub fn sent_per_s(&self) -> f64 {
        let now = Instant::now();
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let cutoff = now.checked_sub(WINDOW).unwrap_or(st.epoch);
        st.sent.retain(|(at, _)| *at >= cutoff);
        let total: u32 = st.sent.iter().map(|(_, n)| *n).sum();
        let elapsed = now.saturating_duration_since(st.epoch).min(WINDOW);
        let secs = elapsed.as_secs_f64().max(1.0);
        f64::from(total) / secs
    }

    pub fn skipped_recently(&self) -> bool {
        let now = Instant::now();
        let st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        st.skipped_at
            .is_some_and(|at| now.saturating_duration_since(at) < SKIPPED_FOR)
    }

    fn record_sent(&self, count: u32) {
        let now = Instant::now();
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let cutoff = now.checked_sub(WINDOW).unwrap_or(st.epoch);
        st.sent.retain(|(at, _)| *at >= cutoff);
        st.sent.push((now, count));
    }

    fn record_skipped(&self) {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        st.skipped_at = Some(Instant::now());
    }
}

pub struct BudgetShare {
    budget: Arc<ProbeBudget>,
    inner: Mutex<ShareState>,
}

struct ShareState {
    tokens: f64,
    last: Instant,
}

impl BudgetShare {
    /// Debt-allowing token bucket: a round of `probes` may send whenever tokens >= 0,
    /// going slightly negative so a 30-TTL initial discovery round never starves.
    pub fn take(&self, probes: u32) -> bool {
        let now = Instant::now();
        let pps = f64::from(self.budget.pps());
        let active = f64::from(self.budget.shares.load(Ordering::Relaxed).max(1));
        let rate = pps / active;
        let cap = (rate * WINDOW.as_secs_f64()).max(f64::from(probes));

        let mut st = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let dt = now.saturating_duration_since(st.last).as_secs_f64();
        st.last = now;
        st.tokens = (st.tokens + dt * rate).min(cap);
        if st.tokens >= 0.0 {
            st.tokens -= f64::from(probes);
            drop(st);
            self.budget.record_sent(probes);
            true
        } else {
            drop(st);
            self.budget.record_skipped();
            false
        }
    }
}

impl Drop for BudgetShare {
    fn drop(&mut self) {
        self.budget.shares.fetch_sub(1, Ordering::Relaxed);
    }
}
