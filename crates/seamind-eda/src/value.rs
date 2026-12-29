use serde::{Deserialize, Serialize};

/// Canonical 64-bit 4-state logic bus value (0 = LOW, 1 = HIGH, X = Floating/High-Z, E = Contention/Error).
///
/// Invariant for every bit `i < width`:
/// - If `error[i] == 1` -> bit is E (contention / error)
/// - Else if `unknown[i] == 1` -> bit is X (floating / high-Z / uninitialized)
/// - Else if `value[i] == 1` -> bit is 1 (HIGH)
/// - Else -> bit is 0 (LOW)
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogicValue {
    pub width: u8,
    pub value: u64,
    pub unknown: u64,
    pub error: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WireVisualState {
    Low,
    High,
    Unknown,
    Error,
    Bus,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ShiftMode {
    Lsl,
    Lsr,
    Asr,
}

#[inline]
pub fn width_mask(width: u8) -> u64 {
    match width {
        0 => 0,
        64..=u8::MAX => u64::MAX,
        w => (1u64 << w) - 1,
    }
}

impl LogicValue {
    pub const ZERO: Self = Self {
        width: 1,
        value: 0,
        unknown: 0,
        error: 0,
    };
    pub const ONE: Self = Self {
        width: 1,
        value: 1,
        unknown: 0,
        error: 0,
    };
    pub const UNKNOWN_1: Self = Self {
        width: 1,
        value: 0,
        unknown: 1,
        error: 0,
    };
    pub const ERROR_1: Self = Self {
        width: 1,
        value: 0,
        unknown: 0,
        error: 1,
    };

    #[inline]
    pub fn new(width: u8, value: u64, unknown: u64, error: u64) -> Self {
        let w = width.clamp(1, 64);
        let mask = width_mask(w);
        let err = error & mask;
        let unk = (unknown & mask) & !err;
        let val = (value & mask) & !err & !unk;
        Self {
            width: w,
            value: val,
            unknown: unk,
            error: err,
        }
    }

    #[inline]
    pub fn known(width: u8, value: u64) -> Self {
        Self::new(width, value, 0, 0)
    }

    #[inline]
    pub fn unknown(width: u8) -> Self {
        let w = width.clamp(1, 64);
        Self::new(w, 0, width_mask(w), 0)
    }

    #[inline]
    pub fn error(width: u8) -> Self {
        let w = width.clamp(1, 64);
        Self::new(w, 0, 0, width_mask(w))
    }

    #[inline]
    pub fn bit(high: bool) -> Self {
        if high {
            Self::ONE
        } else {
            Self::ZERO
        }
    }

    #[inline]
    pub fn is_fully_defined(self) -> bool {
        self.error == 0 && self.unknown == 0
    }

    #[inline]
    pub fn has_error(self) -> bool {
        self.error != 0
    }

    #[inline]
    pub fn has_unknown(self) -> bool {
        self.unknown != 0
    }

    #[inline]
    pub fn is_all_unknown(self) -> bool {
        self.error == 0 && self.unknown == width_mask(self.width)
    }

    #[inline]
    pub fn bit_at(self, idx: u8) -> Self {
        if idx >= self.width {
            return Self::ERROR_1;
        }
        let m = 1u64 << idx;
        if (self.error & m) != 0 {
            Self::ERROR_1
        } else if (self.unknown & m) != 0 {
            Self::UNKNOWN_1
        } else if (self.value & m) != 0 {
            Self::ONE
        } else {
            Self::ZERO
        }
    }

    #[inline]
    pub fn with_bit(self, idx: u8, bit_val: Self) -> Self {
        if idx >= self.width {
            return self;
        }
        let clear = !(1u64 << idx);
        let shift = idx as u32;
        Self::new(
            self.width,
            (self.value & clear) | ((bit_val.value & 1) << shift),
            (self.unknown & clear) | ((bit_val.unknown & 1) << shift),
            (self.error & clear) | ((bit_val.error & 1) << shift),
        )
    }

    /// Resize a value to `target_width` (zero-extend if known, or pad with X if all unknown).
    pub fn resize(self, target_width: u8) -> Self {
        let tw = target_width.clamp(1, 64);
        if tw == self.width {
            return self;
        }
        if tw < self.width {
            return Self::new(tw, self.value, self.unknown, self.error);
        }
        let extra = width_mask(tw) & !width_mask(self.width);
        if self.is_all_unknown() {
            Self::new(tw, self.value, self.unknown | extra, self.error)
        } else {
            Self::new(tw, self.value, self.unknown, self.error)
        }
    }

    pub fn to_signed_i64(self) -> i64 {
        if self.width >= 64 {
            self.value as i64
        } else {
            let sign_bit = 1u64 << (self.width - 1);
            if (self.value & sign_bit) != 0 {
                (self.value | !width_mask(self.width)) as i64
            } else {
                self.value as i64
            }
        }
    }

    pub fn visual_state(self) -> WireVisualState {
        if self.error != 0 {
            WireVisualState::Error
        } else if self.is_all_unknown() {
            WireVisualState::Unknown
        } else if self.width == 1 {
            if (self.value & 1) != 0 {
                WireVisualState::High
            } else {
                WireVisualState::Low
            }
        } else {
            WireVisualState::Bus
        }
    }

    /// Multi-driver wired bus resolution (IEEE-1364 4-state contention semantics):
    /// - `X` combined with `0`/`1` yields `0`/`1`
    /// - `0` combined with `1` yields `E` (short-circuit bus contention!)
    /// - `E` combined with anything yields `E`
    pub fn combine(self, other: Self) -> Self {
        if self.width != other.width {
            return Self::error(self.width.max(other.width));
        }
        let mask = width_mask(self.width);
        let known_a = !(self.error | self.unknown) & mask;
        let known_b = !(other.error | other.unknown) & mask;
        let conflict = known_a & known_b & (self.value ^ other.value);
        let err = (self.error | other.error | conflict) & mask;
        let unk = (self.unknown & other.unknown) & !err & mask;
        let val = ((self.value & known_a) | (other.value & known_b)) & !err & mask;
        Self::new(self.width, val, unk, err)
    }

    pub fn bit_not(self) -> Self {
        let mask = width_mask(self.width);
        let known = !(self.error | self.unknown) & mask;
        Self::new(self.width, (!self.value) & known, self.unknown, self.error)
    }

    /// Dominant-value 4-state bitwise AND (`0 & X = 0`, `0 & E = 0`, `1 & X = X`, `1 & E = E`).
    pub fn bit_and(self, other: Self) -> Self {
        let w = self.width.max(other.width);
        let mask = width_mask(w);
        let zero_a = (!self.value) & (!self.unknown) & (!self.error) & mask;
        let zero_b = (!other.value) & (!other.unknown) & (!other.error) & mask;
        let force_zero = zero_a | zero_b;
        let err = (self.error | other.error) & !force_zero & mask;
        let unk = (self.unknown | other.unknown) & !force_zero & !err & mask;
        let val = (self.value & other.value) & !force_zero & !err & !unk & mask;
        Self::new(w, val, unk, err)
    }

    /// Dominant-value 4-state bitwise OR (`1 | X = 1`, `1 | E = 1`, `0 | X = X`, `0 | E = E`).
    pub fn bit_or(self, other: Self) -> Self {
        let w = self.width.max(other.width);
        let mask = width_mask(w);
        let one_a = self.value & (!self.unknown) & (!self.error) & mask;
        let one_b = other.value & (!other.unknown) & (!other.error) & mask;
        let force_one = one_a | one_b;
        let err = (self.error | other.error) & !force_one & mask;
        let unk = (self.unknown | other.unknown) & !force_one & !err & mask;
        let val = force_one;
        Self::new(w, val, unk, err)
    }

    pub fn bit_xor(self, other: Self) -> Self {
        let w = self.width.max(other.width);
        let mask = width_mask(w);
        let err = (self.error | other.error) & mask;
        let unk = (self.unknown | other.unknown) & !err & mask;
        let val = (self.value ^ other.value) & !err & !unk & mask;
        Self::new(w, val, unk, err)
    }

    pub fn add_with_carry(self, other: Self, cin: Self) -> (Self, Self) {
        let w = self.width.max(other.width);
        if self.has_error() || other.has_error() || cin.has_error() {
            return (Self::error(w), Self::ERROR_1);
        }
        if self.has_unknown() || other.has_unknown() || cin.has_unknown() {
            return (Self::unknown(w), Self::UNKNOWN_1);
        }
        let c_in = (cin.value & 1) as u128;
        let a = (self.value & width_mask(w)) as u128;
        let b = (other.value & width_mask(w)) as u128;
        let sum = a + b + c_in;
        let cout = ((sum >> w) & 1) != 0;
        (Self::known(w, (sum as u64) & width_mask(w)), Self::bit(cout))
    }

    pub fn sub_with_borrow(self, other: Self, bin: Self) -> (Self, Self) {
        let w = self.width.max(other.width);
        if self.has_error() || other.has_error() || bin.has_error() {
            return (Self::error(w), Self::ERROR_1);
        }
        if self.has_unknown() || other.has_unknown() || bin.has_unknown() {
            return (Self::unknown(w), Self::UNKNOWN_1);
        }
        let b_in = (bin.value & 1) as u128;
        let a = (self.value & width_mask(w)) as u128;
        let b = (other.value & width_mask(w)) as u128;
        let rhs = b + b_in;
        let borrow = a < rhs;
        let diff = a.wrapping_sub(rhs) as u64 & width_mask(w);
        (Self::known(w, diff), Self::bit(borrow))
    }

    pub fn shift(self, amount: Self, mode: ShiftMode) -> Self {
        if self.has_error() || amount.has_error() {
            return Self::error(self.width);
        }
        if self.has_unknown() || amount.has_unknown() {
            return Self::unknown(self.width);
        }
        let amt = (amount.value as u32).min(64);
        let mask = width_mask(self.width);
        let res = match mode {
            ShiftMode::Lsl => {
                if amt >= self.width as u32 {
                    0
                } else {
                    (self.value << amt) & mask
                }
            }
            ShiftMode::Lsr => {
                if amt >= self.width as u32 {
                    0
                } else {
                    (self.value & mask) >> amt
                }
            }
            ShiftMode::Asr => {
                let signed = self.to_signed_i64();
                let shifted = if amt >= 64 {
                    if signed < 0 { -1i64 } else { 0i64 }
                } else {
                    signed >> amt
                };
                (shifted as u64) & mask
            }
        };
        Self::known(self.width, res)
    }

    pub fn format_hex(self) -> String {
        if self.width == 1 {
            return match self.visual_state() {
                WireVisualState::Error => "E".to_string(),
                WireVisualState::Unknown => "X".to_string(),
                WireVisualState::High => "1".to_string(),
                WireVisualState::Low => "0".to_string(),
                WireVisualState::Bus => "?".to_string(),
            };
        }
        let digits = ((self.width as usize) + 3) / 4;
        let mut s = String::with_capacity(digits + 2);
        s.push_str("0x");
        for d in (0..digits).rev() {
            let shift = (d * 4) as u32;
            let nib_err = (self.error >> shift) & 0xf;
            let nib_unk = (self.unknown >> shift) & 0xf;
            if nib_err != 0 {
                s.push('E');
            } else if nib_unk != 0 {
                s.push('X');
            } else {
                let v = ((self.value >> shift) & 0xf) as u8;
                let ch = if v < 10 { b'0' + v } else { b'A' + (v - 10) };
                s.push(ch as char);
            }
        }
        s
    }

    pub fn format_bin(self) -> String {
        let mut s = String::with_capacity(self.width as usize);
        for i in (0..self.width).rev() {
            let m = 1u64 << i;
            if (self.error & m) != 0 {
                s.push('E');
            } else if (self.unknown & m) != 0 {
                s.push('X');
            } else if (self.value & m) != 0 {
                s.push('1');
            } else {
                s.push('0');
            }
        }
        s
    }
}
