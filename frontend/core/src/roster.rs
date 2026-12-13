use std::borrow::Cow;
use wasm_bindgen::prelude::*;

fn trim(value: &str) -> &str {
    // Match JS trim(), including a BOM and excluding NEXT LINE.
    value.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}'))
}

// Excel pastes use tabs. CSV allows doubled quotes and embedded commas, never multiline cells.
fn fields(line: &str) -> Option<[Cow<'_, str>; 4]> {
    let tsv = line.contains('\t');
    if tsv || !line.contains('"') {
        let mut columns = line.split(if tsv { '\t' } else { ',' });
        let values = [
            columns.next()?,
            columns.next()?,
            columns.next()?,
            columns.next()?,
        ];
        return columns
            .next()
            .is_none()
            .then(|| values.map(|v| Cow::Borrowed(trim(v))));
    }
    let mut rest = Some(line);
    let mut values: [Cow<'_, str>; 4] = Default::default();
    for value in &mut values {
        let s = rest?;
        if let Some(quoted) = s.strip_prefix('"') {
            let mut end = 0;
            loop {
                end += quoted[end..].find('"')?;
                let tail = &quoted[end + 1..];
                if tail.starts_with('"') {
                    end += 2;
                    continue;
                }
                rest = if tail.is_empty() {
                    None
                } else {
                    Some(tail.strip_prefix(',')?)
                };
                *value = Cow::Owned(trim(&quoted[..end]).replace("\"\"", "\""));
                break;
            }
        } else {
            let (field, tail) = s
                .split_once(',')
                .map_or((s, None), |(left, right)| (left, Some(right)));
            if field.contains('"') {
                return None;
            }
            *value = Cow::Borrowed(trim(field));
            rest = tail;
        }
    }
    rest.is_none().then_some(values)
}

const LIMIT: &str = "한 번에 1~200행을 입력하세요.";

fn parse(input: &str) -> Result<String, String> {
    let mut output = String::with_capacity(input.len().min(384 * 1024));
    let mut count = 0;
    let input = input.strip_prefix('\u{feff}').unwrap_or(input);
    // lines() consumes LF and CRLF. Older exports also use standalone CR.
    for (i, line) in input.lines().flat_map(|line| line.split('\r')).enumerate() {
        if trim(line).is_empty() {
            continue;
        }
        let invalid = || {
            format!(
                "{}행을 확인하세요. 이름, 전화번호, 상품, 상태(유지 또는 해지) 네 칸이 필요합니다.",
                i + 1
            )
        };
        let [name, phone, product, status] = fields(line).ok_or_else(invalid)?;
        if count == 0
            && name == "이름"
            && phone == "전화번호"
            && product == "상품"
            && status == "상태"
        {
            continue;
        }
        for (field, limit) in [(&name, 160), (&phone, 40), (&product, 160)] {
            if field.is_empty() || (field.len() > limit && field.encode_utf16().count() > limit) {
                return Err(invalid());
            }
        }
        let status = match status.as_ref() {
            "유지" => "active",
            "해지" => "cancelled",
            _ => return Err(invalid()),
        };
        if count == 200 {
            return Err(LIMIT.into());
        }
        // No field can contain a tab. Pass the entire batch across the WASM boundary once.
        if count > 0 {
            output.push('\t');
        }
        for field in [&name, &phone, &product] {
            output.push_str(field);
            output.push('\t');
        }
        output.push_str(status);
        count += 1;
    }
    if count == 0 {
        Err(LIMIT.into())
    } else {
        Ok(output)
    }
}

#[wasm_bindgen]
pub fn parse_roster(input: &str) -> Result<String, JsError> {
    parse(input).map_err(|e| JsError::new(&e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_quotes_and_mixed_line_endings() {
        assert_eq!(parse("\u{feff}이름,전화번호,상품,상태\r\n가,01,\"나,\"\"다\"\"\",유지\r라\t02\t 마 \t해지").unwrap(),
            "가\t01\t나,\"다\"\tactive\t라\t02\t마\tcancelled");
    }

    #[test]
    fn rejects_extra_data_and_does_not_echo_it() {
        for line in [
            "가,01,예시,유지,",
            "가,01,\"예시\"외,유지",
            "가,01,\"예시,유지",
            "가\t01\t예시\t유지\t메모",
        ] {
            let error = parse(&format!("\r\n\n{line}")).unwrap_err();
            assert!(error.starts_with("3행"));
            assert!(!error.contains("예시"));
        }
    }
}
