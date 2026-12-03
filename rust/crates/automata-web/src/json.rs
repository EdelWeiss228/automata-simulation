//! Minimal JSON helpers for the std-only web layer.

/// Escapes a string for embedding inside a JSON string literal.
pub fn escape(input: &str) -> String {
    let mut output = String::with_capacity(input.len());
    for character in input.chars() {
        match character {
            '"' => output.push_str("\\\""),
            '\\' => output.push_str("\\\\"),
            '\n' => output.push_str("\\n"),
            '\r' => output.push_str("\\r"),
            '\t' => output.push_str("\\t"),
            character if character < ' ' => {
                output.push_str(&format!("\\u{:04x}", character as u32));
            }
            character => output.push(character),
        }
    }
    output
}

/// Renders a JSON string literal.
pub fn string(value: &str) -> String {
    format!("\"{}\"", escape(value))
}

/// Renders a finite number, or `null` for NaN/infinity.
pub fn number(value: f64) -> String {
    if value.is_finite() {
        format!("{value:.6}")
    } else {
        "null".to_string()
    }
}

/// Renders a `key: value` pair with an escaped key.
pub fn field(key: &str, value: &str) -> String {
    format!("{}:{}", string(key), value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escapes_quotes_and_control_characters() {
        assert_eq!(escape("a\"b\\c\n\t"), "a\\\"b\\\\c\\n\\t");
        assert_eq!(escape("\u{1}"), "\\u0001");
        assert_eq!(string("привет"), "\"привет\"");
    }

    #[test]
    fn non_finite_numbers_become_null() {
        assert_eq!(number(f64::NAN), "null");
        assert_eq!(number(f64::INFINITY), "null");
        assert_eq!(number(1.5), "1.500000");
    }

    #[test]
    fn parses_nested_demo_json() {
        let value = Value::parse(
            r#"{"seed":42,"days":30,"counts":{"Erudition":10},"names":["П","Ф"],"ok":true}"#,
        )
        .expect("json");
        assert_eq!(value.get("seed").and_then(Value::as_u64), Some(42));
        assert_eq!(
            value
                .get("counts")
                .and_then(|counts| counts.get("Erudition"))
                .and_then(Value::as_u64),
            Some(10)
        );
        assert_eq!(value.get("ok").and_then(Value::as_bool), Some(true));
        assert_eq!(value.get("missing"), None);
    }

    #[test]
    fn rejects_truncated_json() {
        assert!(Value::parse(r#"{"seed":42"#).is_err());
        assert!(Value::parse(r#"{"seed":}"#).is_err());
    }
}

/// Parsed JSON value used by the demo request body.
#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Null,
    Bool(bool),
    Number(f64),
    String(String),
    Array(Vec<Value>),
    Object(Vec<(String, Value)>),
}

impl Value {
    pub fn parse(text: &str) -> Result<Self, String> {
        let mut parser = Parser {
            bytes: text.as_bytes(),
            position: 0,
            depth: 0,
        };
        let value = parser.value()?;
        parser.skip_whitespace();
        if parser.position != parser.bytes.len() {
            return Err(format!(
                "unexpected trailing data at byte {}",
                parser.position
            ));
        }
        Ok(value)
    }

    pub fn get(&self, key: &str) -> Option<&Value> {
        match self {
            Self::Object(entries) => entries
                .iter()
                .find(|(name, _)| name == key)
                .map(|(_, value)| value),
            _ => None,
        }
    }

    pub fn as_str(&self) -> Option<&str> {
        match self {
            Self::String(value) => Some(value),
            _ => None,
        }
    }

    pub fn as_f64(&self) -> Option<f64> {
        match self {
            Self::Number(value) => Some(*value),
            _ => None,
        }
    }

    pub fn as_u64(&self) -> Option<u64> {
        self.as_f64()
            .filter(|value| *value >= 0.0 && value.fract() == 0.0 && *value <= u64::MAX as f64)
            .map(|value| value as u64)
    }

    pub fn as_bool(&self) -> Option<bool> {
        match self {
            Self::Bool(value) => Some(*value),
            _ => None,
        }
    }
}

struct Parser<'a> {
    bytes: &'a [u8],
    position: usize,
    depth: usize,
}

impl Parser<'_> {
    fn value(&mut self) -> Result<Value, String> {
        self.skip_whitespace();
        let Some(&byte) = self.bytes.get(self.position) else {
            return Err("unexpected end of JSON".to_string());
        };
        match byte {
            b'n' => {
                self.keyword(b"null")?;
                Ok(Value::Null)
            }
            b't' => {
                self.keyword(b"true")?;
                Ok(Value::Bool(true))
            }
            b'f' => {
                self.keyword(b"false")?;
                Ok(Value::Bool(false))
            }
            b'"' => Ok(Value::String(self.string()?)),
            b'[' => self.array(),
            b'{' => self.object(),
            b'-' | b'0'..=b'9' => self.number(),
            other => Err(format!(
                "unexpected byte {:?} at position {}",
                other as char, self.position
            )),
        }
    }

    fn keyword(&mut self, keyword: &[u8]) -> Result<(), String> {
        if self.bytes[self.position..].starts_with(keyword) {
            self.position += keyword.len();
            Ok(())
        } else {
            Err(format!("invalid literal at position {}", self.position))
        }
    }

    fn string(&mut self) -> Result<String, String> {
        self.position += 1;
        let mut output = String::new();
        loop {
            let Some(&byte) = self.bytes.get(self.position) else {
                return Err("unterminated string".to_string());
            };
            self.position += 1;
            match byte {
                b'"' => return Ok(output),
                b'\\' => {
                    let Some(&escape) = self.bytes.get(self.position) else {
                        return Err("unterminated escape".to_string());
                    };
                    self.position += 1;
                    match escape {
                        b'"' => output.push('"'),
                        b'\\' => output.push('\\'),
                        b'/' => output.push('/'),
                        b'b' => output.push('\u{0008}'),
                        b'f' => output.push('\u{000c}'),
                        b'n' => output.push('\n'),
                        b'r' => output.push('\r'),
                        b't' => output.push('\t'),
                        b'u' => output.push(self.unicode_escape()?),
                        other => {
                            return Err(format!("invalid escape \\{}", other as char));
                        }
                    }
                }
                byte if byte < 0x20 => {
                    return Err("control character in string".to_string());
                }
                _ => {
                    let start = self.position - 1;
                    let width = utf8_width(byte);
                    if self.position - 1 + width > self.bytes.len() {
                        return Err("truncated UTF-8 sequence".to_string());
                    }
                    let text = std::str::from_utf8(&self.bytes[start..start + width])
                        .map_err(|_| "invalid UTF-8 in string".to_string())?;
                    output.push_str(text);
                    self.position = start + width;
                }
            }
        }
    }

    fn unicode_escape(&mut self) -> Result<char, String> {
        let first = self.hex4()?;
        if (0xD800..=0xDBFF).contains(&first) {
            if self.bytes.get(self.position..self.position + 2) != Some(b"\\u") {
                return Err("unpaired UTF-16 surrogate".to_string());
            }
            self.position += 2;
            let second = self.hex4()?;
            if !(0xDC00..=0xDFFF).contains(&second) {
                return Err("invalid UTF-16 surrogate pair".to_string());
            }
            let code =
                0x1_0000 + ((u32::from(first) - 0xD800) << 10) + (u32::from(second) - 0xDC00);
            char::from_u32(code).ok_or_else(|| "invalid Unicode code point".to_string())
        } else {
            char::from_u32(u32::from(first)).ok_or_else(|| "invalid Unicode code point".to_string())
        }
    }

    fn hex4(&mut self) -> Result<u16, String> {
        if self.position + 4 > self.bytes.len() {
            return Err("truncated \\u escape".to_string());
        }
        let mut value = 0_u16;
        for _ in 0..4 {
            let digit = match self.bytes[self.position] {
                b'0'..=b'9' => self.bytes[self.position] - b'0',
                b'a'..=b'f' => self.bytes[self.position] - b'a' + 10,
                b'A'..=b'F' => self.bytes[self.position] - b'A' + 10,
                _ => return Err("invalid hex digit in \\u escape".to_string()),
            };
            value = value * 16 + u16::from(digit);
            self.position += 1;
        }
        Ok(value)
    }

    fn number(&mut self) -> Result<Value, String> {
        let start = self.position;
        if self.bytes.get(self.position) == Some(&b'-') {
            self.position += 1;
        }
        while matches!(self.bytes.get(self.position), Some(b'0'..=b'9')) {
            self.position += 1;
        }
        if self.bytes.get(self.position) == Some(&b'.') {
            self.position += 1;
            while matches!(self.bytes.get(self.position), Some(b'0'..=b'9')) {
                self.position += 1;
            }
        }
        if matches!(self.bytes.get(self.position), Some(b'e' | b'E')) {
            self.position += 1;
            if matches!(self.bytes.get(self.position), Some(b'+' | b'-')) {
                self.position += 1;
            }
            while matches!(self.bytes.get(self.position), Some(b'0'..=b'9')) {
                self.position += 1;
            }
        }
        let text = std::str::from_utf8(&self.bytes[start..self.position])
            .map_err(|_| "invalid number".to_string())?;
        text.parse::<f64>()
            .map(Value::Number)
            .map_err(|_| format!("invalid number {text}"))
    }

    fn array(&mut self) -> Result<Value, String> {
        self.enter()?;
        self.position += 1;
        let mut values = Vec::new();
        self.skip_whitespace();
        if self.bytes.get(self.position) == Some(&b']') {
            self.position += 1;
            self.depth -= 1;
            return Ok(Value::Array(values));
        }
        loop {
            values.push(self.value()?);
            self.skip_whitespace();
            match self.bytes.get(self.position) {
                Some(b',') => self.position += 1,
                Some(b']') => {
                    self.position += 1;
                    self.depth -= 1;
                    return Ok(Value::Array(values));
                }
                _ => return Err("expected `,` or `]`".to_string()),
            }
        }
    }

    fn object(&mut self) -> Result<Value, String> {
        self.enter()?;
        self.position += 1;
        let mut entries = Vec::new();
        self.skip_whitespace();
        if self.bytes.get(self.position) == Some(&b'}') {
            self.position += 1;
            self.depth -= 1;
            return Ok(Value::Object(entries));
        }
        loop {
            self.skip_whitespace();
            if self.bytes.get(self.position) != Some(&b'"') {
                return Err("object key must be a string".to_string());
            }
            let key = self.string()?;
            self.skip_whitespace();
            if self.bytes.get(self.position) != Some(&b':') {
                return Err("expected `:` after object key".to_string());
            }
            self.position += 1;
            entries.push((key, self.value()?));
            self.skip_whitespace();
            match self.bytes.get(self.position) {
                Some(b',') => self.position += 1,
                Some(b'}') => {
                    self.position += 1;
                    self.depth -= 1;
                    return Ok(Value::Object(entries));
                }
                _ => return Err("expected `,` or `}`".to_string()),
            }
        }
    }

    fn enter(&mut self) -> Result<(), String> {
        self.depth += 1;
        if self.depth > 64 {
            return Err("JSON is nested too deeply".to_string());
        }
        Ok(())
    }

    fn skip_whitespace(&mut self) {
        while matches!(
            self.bytes.get(self.position),
            Some(b' ' | b'\n' | b'\r' | b'\t')
        ) {
            self.position += 1;
        }
    }
}

fn utf8_width(first: u8) -> usize {
    if first < 0x80 {
        1
    } else if first >> 5 == 0b110 {
        2
    } else if first >> 4 == 0b1110 {
        3
    } else if first >> 3 == 0b11110 {
        4
    } else {
        1
    }
}
