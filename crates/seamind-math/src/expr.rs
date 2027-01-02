//! Compiled Stack-Bytecode Math Expression Virtual Machine.
//!
//! Compiles human-readable formulas (`sin(x^2 + y^2) * exp(-0.2*(x^2+y^2))`, implicit
//! multiplication `2x`, `3sin(x)`, named parameters) into a compact flat `Vec<Op>` executed
//! on a stack array with zero heap allocations per evaluation.

use std::collections::HashMap;
use std::f64::consts::{E, PI, TAU};

#[derive(Debug, Clone, Copy, PartialEq)]
enum Op {
    PushConst(f64),
    LoadVar(u8), // 0=x/u, 1=y/v, 2=z, 3=t
    Add,
    Sub,
    Mul,
    Div,
    Pow,
    Neg,
    Sin,
    Cos,
    Tan,
    Asin,
    Acos,
    Atan,
    Sinh,
    Cosh,
    Tanh,
    Exp,
    Ln,
    Log10,
    Log2,
    Sqrt,
    Cbrt,
    Abs,
    Floor,
    Ceil,
    Round,
    Sign,
    Atan2,
    Min,
    Max,
    Mod,
}

#[derive(Debug, Clone)]
pub struct CompiledExpr {
    ops: Vec<Op>,
}

impl CompiledExpr {
    pub fn compile(
        source: &str,
        var_names: &[&str],
        params: &HashMap<String, f64>,
    ) -> Result<Self, String> {
        let tokens = tokenize(source)?;
        let mut parser = Parser::new(&tokens, var_names, params);
        let mut ops = Vec::with_capacity(tokens.len() * 2);
        parser.parse_expr(&mut ops)?;
        if !parser.is_eof() {
            return Err(format!("Unexpected token near {:?}", parser.peek()));
        }
        Ok(Self { ops })
    }

    #[inline]
    pub fn eval(&self, vars: [f64; 4]) -> f64 {
        let mut stack = [0.0f64; 64];
        let mut sp: usize = 0;

        for &op in &self.ops {
            match op {
                Op::PushConst(v) => {
                    if sp >= 64 {
                        return f64::NAN;
                    }
                    stack[sp] = v;
                    sp += 1;
                }
                Op::LoadVar(idx) => {
                    if sp >= 64 {
                        return f64::NAN;
                    }
                    stack[sp] = vars[idx as usize];
                    sp += 1;
                }
                Op::Neg => {
                    if sp == 0 {
                        return f64::NAN;
                    }
                    stack[sp - 1] = -stack[sp - 1];
                }
                Op::Add => {
                    if sp < 2 {
                        return f64::NAN;
                    }
                    sp -= 1;
                    stack[sp - 1] += stack[sp];
                }
                Op::Sub => {
                    if sp < 2 {
                        return f64::NAN;
                    }
                    sp -= 1;
                    stack[sp - 1] -= stack[sp];
                }
                Op::Mul => {
                    if sp < 2 {
                        return f64::NAN;
                    }
                    sp -= 1;
                    stack[sp - 1] *= stack[sp];
                }
                Op::Div => {
                    if sp < 2 {
                        return f64::NAN;
                    }
                    sp -= 1;
                    stack[sp - 1] /= stack[sp];
                }
                Op::Pow => {
                    if sp < 2 {
                        return f64::NAN;
                    }
                    sp -= 1;
                    stack[sp - 1] = stack[sp - 1].powf(stack[sp]);
                }
                Op::Mod => {
                    if sp < 2 {
                        return f64::NAN;
                    }
                    sp -= 1;
                    stack[sp - 1] %= stack[sp];
                }
                Op::Atan2 => {
                    if sp < 2 {
                        return f64::NAN;
                    }
                    sp -= 1;
                    stack[sp - 1] = stack[sp - 1].atan2(stack[sp]);
                }
                Op::Min => {
                    if sp < 2 {
                        return f64::NAN;
                    }
                    sp -= 1;
                    stack[sp - 1] = stack[sp - 1].min(stack[sp]);
                }
                Op::Max => {
                    if sp < 2 {
                        return f64::NAN;
                    }
                    sp -= 1;
                    stack[sp - 1] = stack[sp - 1].max(stack[sp]);
                }
                Op::Sin => stack[sp - 1] = stack[sp - 1].sin(),
                Op::Cos => stack[sp - 1] = stack[sp - 1].cos(),
                Op::Tan => stack[sp - 1] = stack[sp - 1].tan(),
                Op::Asin => stack[sp - 1] = stack[sp - 1].asin(),
                Op::Acos => stack[sp - 1] = stack[sp - 1].acos(),
                Op::Atan => stack[sp - 1] = stack[sp - 1].atan(),
                Op::Sinh => stack[sp - 1] = stack[sp - 1].sinh(),
                Op::Cosh => stack[sp - 1] = stack[sp - 1].cosh(),
                Op::Tanh => stack[sp - 1] = stack[sp - 1].tanh(),
                Op::Exp => stack[sp - 1] = stack[sp - 1].exp(),
                Op::Ln => stack[sp - 1] = stack[sp - 1].ln(),
                Op::Log10 => stack[sp - 1] = stack[sp - 1].log10(),
                Op::Log2 => stack[sp - 1] = stack[sp - 1].log2(),
                Op::Sqrt => stack[sp - 1] = stack[sp - 1].sqrt(),
                Op::Cbrt => stack[sp - 1] = stack[sp - 1].cbrt(),
                Op::Abs => stack[sp - 1] = stack[sp - 1].abs(),
                Op::Floor => stack[sp - 1] = stack[sp - 1].floor(),
                Op::Ceil => stack[sp - 1] = stack[sp - 1].ceil(),
                Op::Round => stack[sp - 1] = stack[sp - 1].round(),
                Op::Sign => {
                    let v = stack[sp - 1];
                    stack[sp - 1] = if v > 0.0 {
                        1.0
                    } else if v < 0.0 {
                        -1.0
                    } else {
                        0.0
                    };
                }
            }
        }
        if sp == 1 {
            stack[0]
        } else {
            f64::NAN
        }
    }

    #[inline]
    pub fn eval2(&self, x: f64, y: f64) -> f64 {
        self.eval([x, y, 0.0, 0.0])
    }

    #[inline]
    pub fn eval3(&self, x: f64, y: f64, z: f64) -> f64 {
        self.eval([x, y, z, 0.0])
    }

    /// Central-difference partial derivative with respect to variable `var_idx` (0=x, 1=y, 2=z).
    #[inline]
    pub fn partial(&self, vars: [f64; 4], var_idx: usize) -> f64 {
        let h = 1e-5;
        let mut plus = vars;
        let mut minus = vars;
        plus[var_idx] += h;
        minus[var_idx] -= h;
        (self.eval(plus) - self.eval(minus)) / (2.0 * h)
    }
}

#[derive(Debug, Clone, PartialEq)]
enum Token {
    Num(f64),
    Ident(String),
    Plus,
    Minus,
    Star,
    Slash,
    Caret,
    Percent,
    LParen,
    RParen,
    Comma,
}

fn tokenize(raw: &str) -> Result<Vec<Token>, String> {
    // Allow optional `z = ...` or `f(x, y) = ...` prefix cleanly
    let trimmed = raw.trim();
    let source = if let Some(eq_idx) = trimmed.find('=') {
        let lhs = trimmed[..eq_idx].trim();
        let rhs = trimmed[eq_idx + 1..].trim();
        if lhs.is_empty() || rhs.is_empty() {
            trimmed
        } else if lhs.eq_ignore_ascii_case("z")
            || lhs.eq_ignore_ascii_case("y")
            || lhs.contains('(')
        {
            rhs
        } else {
            // Implicit equation `lhs = rhs` -> `(lhs) - (rhs)` handled by caller or here
            return tokenize(&format!("({lhs}) - ({rhs})"));
        }
    } else {
        trimmed
    };

    let bytes = source.as_bytes();
    let mut i = 0usize;
    let mut tokens = Vec::with_capacity(bytes.len() / 2 + 4);

    while i < bytes.len() {
        let b = bytes[i];
        if b.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        if b.is_ascii_digit() || (b == b'.' && i + 1 < bytes.len() && bytes[i + 1].is_ascii_digit()) {
            let start = i;
            let mut has_dot = b == b'.';
            i += 1;
            while i < bytes.len() {
                let c = bytes[i];
                if c.is_ascii_digit() {
                    i += 1;
                } else if c == b'.' && !has_dot {
                    has_dot = true;
                    i += 1;
                } else if (c == b'e' || c == b'E') && i + 1 < bytes.len() {
                    i += 1;
                    if bytes[i] == b'+' || bytes[i] == b'-' {
                        i += 1;
                    }
                } else {
                    break;
                }
            }
            let num: f64 = source[start..i]
                .parse()
                .map_err(|_| format!("Invalid number '{}'", &source[start..i]))?;
            tokens.push(Token::Num(num));
            continue;
        }
        if b.is_ascii_alphabetic() || b == b'_' {
            let start = i;
            i += 1;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            tokens.push(Token::Ident(source[start..i].to_string()));
            continue;
        }
        // Unicode pi `π`
        if source[i..].starts_with('π') {
            tokens.push(Token::Ident("pi".to_string()));
            i += 'π'.len_utf8();
            continue;
        }
        if source[i..].starts_with("**") {
            tokens.push(Token::Caret);
            i += 2;
            continue;
        }
        match b {
            b'+' => tokens.push(Token::Plus),
            b'-' => tokens.push(Token::Minus),
            b'*' => tokens.push(Token::Star),
            b'/' => tokens.push(Token::Slash),
            b'^' => tokens.push(Token::Caret),
            b'%' => tokens.push(Token::Percent),
            b'(' => tokens.push(Token::LParen),
            b')' => tokens.push(Token::RParen),
            b',' => tokens.push(Token::Comma),
            _ => return Err(format!("Unsupported character '{}' in expression", b as char)),
        }
        i += 1;
    }

    if tokens.is_empty() {
        return Err("Empty math expression".to_string());
    }

    // Insert implicit multiplication: `2x`, `2(x+1)`, `)(`, `x sin(y)`
    let mut expanded = Vec::with_capacity(tokens.len() + 8);
    for idx in 0..tokens.len() {
        let cur = tokens[idx].clone();
        if let Some(prev) = expanded.last() {
            let prev_is_val = matches!(prev, Token::Num(_) | Token::RParen)
                || matches!(prev, Token::Ident(name) if !is_builtin_fn(name));
            let cur_starts_val = matches!(cur, Token::Num(_) | Token::Ident(_) | Token::LParen);
            let prev_is_fn_call = matches!(prev, Token::Ident(name) if is_builtin_fn(name))
                && matches!(cur, Token::LParen);
            if prev_is_val && cur_starts_val && !prev_is_fn_call {
                expanded.push(Token::Star);
            }
        }
        expanded.push(cur);
    }

    Ok(expanded)
}

fn is_builtin_fn(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "sin"
            | "cos"
            | "tan"
            | "asin"
            | "acos"
            | "atan"
            | "atan2"
            | "sinh"
            | "cosh"
            | "tanh"
            | "exp"
            | "ln"
            | "log"
            | "log10"
            | "log2"
            | "sqrt"
            | "cbrt"
            | "abs"
            | "floor"
            | "ceil"
            | "round"
            | "sign"
            | "min"
            | "max"
            | "pow"
    )
}

struct Parser<'a> {
    tokens: &'a [Token],
    pos: usize,
    var_names: &'a [&'a str],
    params: &'a HashMap<String, f64>,
}

impl<'a> Parser<'a> {
    fn new(
        tokens: &'a [Token],
        var_names: &'a [&'a str],
        params: &'a HashMap<String, f64>,
    ) -> Self {
        Self {
            tokens,
            pos: 0,
            var_names,
            params,
        }
    }

    fn is_eof(&self) -> bool {
        self.pos >= self.tokens.len()
    }

    fn peek(&self) -> Option<&Token> {
        self.tokens.get(self.pos)
    }

    fn next(&mut self) -> Option<&Token> {
        let tok = self.tokens.get(self.pos);
        if tok.is_some() {
            self.pos += 1;
        }
        tok
    }

    fn parse_expr(&mut self, out: &mut Vec<Op>) -> Result<(), String> {
        self.parse_add(out)
    }

    fn parse_add(&mut self, out: &mut Vec<Op>) -> Result<(), String> {
        self.parse_mul(out)?;
        while let Some(tok) = self.peek() {
            match tok {
                Token::Plus => {
                    self.next();
                    self.parse_mul(out)?;
                    out.push(Op::Add);
                }
                Token::Minus => {
                    self.next();
                    self.parse_mul(out)?;
                    out.push(Op::Sub);
                }
                _ => break,
            }
        }
        Ok(())
    }

    fn parse_mul(&mut self, out: &mut Vec<Op>) -> Result<(), String> {
        self.parse_unary(out)?;
        while let Some(tok) = self.peek() {
            match tok {
                Token::Star => {
                    self.next();
                    self.parse_unary(out)?;
                    out.push(Op::Mul);
                }
                Token::Slash => {
                    self.next();
                    self.parse_unary(out)?;
                    out.push(Op::Div);
                }
                Token::Percent => {
                    self.next();
                    self.parse_unary(out)?;
                    out.push(Op::Mod);
                }
                _ => break,
            }
        }
        Ok(())
    }

    fn parse_unary(&mut self, out: &mut Vec<Op>) -> Result<(), String> {
        match self.peek() {
            Some(Token::Plus) => {
                self.next();
                self.parse_unary(out)
            }
            Some(Token::Minus) => {
                self.next();
                self.parse_unary(out)?;
                out.push(Op::Neg);
                Ok(())
            }
            _ => self.parse_pow(out),
        }
    }

    fn parse_pow(&mut self, out: &mut Vec<Op>) -> Result<(), String> {
        self.parse_primary(out)?;
        if matches!(self.peek(), Some(Token::Caret)) {
            self.next();
            self.parse_unary(out)?;
            out.push(Op::Pow);
        }
        Ok(())
    }

    fn parse_primary(&mut self, out: &mut Vec<Op>) -> Result<(), String> {
        match self.next().cloned() {
            Some(Token::Num(v)) => {
                out.push(Op::PushConst(v));
                Ok(())
            }
            Some(Token::LParen) => {
                self.parse_expr(out)?;
                if !matches!(self.next(), Some(Token::RParen)) {
                    return Err("Missing closing ')'".to_string());
                }
                Ok(())
            }
            Some(Token::Ident(name)) => {
                if matches!(self.peek(), Some(Token::LParen)) {
                    self.next();
                    let mut arg_count = 0usize;
                    if !matches!(self.peek(), Some(Token::RParen)) {
                        loop {
                            self.parse_expr(out)?;
                            arg_count += 1;
                            if matches!(self.peek(), Some(Token::Comma)) {
                                self.next();
                            } else {
                                break;
                            }
                        }
                    }
                    if !matches!(self.next(), Some(Token::RParen)) {
                        return Err(format!("Missing ')' after function {name}"));
                    }
                    let op = match (name.to_ascii_lowercase().as_str(), arg_count) {
                        ("sin", 1) => Op::Sin,
                        ("cos", 1) => Op::Cos,
                        ("tan", 1) => Op::Tan,
                        ("asin", 1) => Op::Asin,
                        ("acos", 1) => Op::Acos,
                        ("atan", 1) => Op::Atan,
                        ("sinh", 1) => Op::Sinh,
                        ("cosh", 1) => Op::Cosh,
                        ("tanh", 1) => Op::Tanh,
                        ("exp", 1) => Op::Exp,
                        ("ln" | "log", 1) => Op::Ln,
                        ("log10", 1) => Op::Log10,
                        ("log2", 1) => Op::Log2,
                        ("sqrt", 1) => Op::Sqrt,
                        ("cbrt", 1) => Op::Cbrt,
                        ("abs", 1) => Op::Abs,
                        ("floor", 1) => Op::Floor,
                        ("ceil", 1) => Op::Ceil,
                        ("round", 1) => Op::Round,
                        ("sign", 1) => Op::Sign,
                        ("atan2", 2) => Op::Atan2,
                        ("min", 2) => Op::Min,
                        ("max", 2) => Op::Max,
                        ("pow", 2) => Op::Pow,
                        _ => {
                            return Err(format!(
                                "Unknown function '{name}' with {arg_count} arguments"
                            ))
                        }
                    };
                    out.push(op);
                    return Ok(());
                }

                // Resolve bound coordinate variables first
                for (idx, &vname) in self.var_names.iter().enumerate() {
                    if name == vname {
                        out.push(Op::LoadVar(idx as u8));
                        return Ok(());
                    }
                }
                // Resolve user parameters
                if let Some(&param_val) = self.params.get(&name) {
                    out.push(Op::PushConst(param_val));
                    return Ok(());
                }
                // Built-in constants
                match name.to_ascii_lowercase().as_str() {
                    "pi" => out.push(Op::PushConst(PI)),
                    "tau" => out.push(Op::PushConst(TAU)),
                    "e" => out.push(Op::PushConst(E)),
                    _ => return Err(format!("Unknown identifier '{name}'")),
                }
                Ok(())
            }
            other => Err(format!("Unexpected token {other:?}")),
        }
    }
}
