use wasm_bindgen::prelude::*;

// The accepted alphabet fits in the BMP. Pack each adjacent pair in one u32.
fn bigrams(line: &str) -> Vec<u32> {
    let mut pairs = Vec::new();
    let mut previous = None;
    for c in line.chars() {
        if !matches!(c, '가'..='힣' | 'a'..='z' | '0'..='9') {
            previous = None;
            continue;
        }
        if let Some(first) = previous {
            pairs.push((first << 16) | c as u32);
        }
        previous = Some(c as u32);
    }
    pairs.sort_unstable();
    pairs.dedup();
    pairs
}

fn similarity(a: &[u32], b: &[u32]) -> f64 {
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let (mut i, mut j, mut shared) = (0, 0, 0);
    while i < a.len() && j < b.len() {
        match a[i].cmp(&b[j]) {
            std::cmp::Ordering::Less => i += 1,
            std::cmp::Ordering::Greater => j += 1,
            std::cmp::Ordering::Equal => {
                i += 1;
                j += 1;
                shared += 1;
            }
        }
    }
    f64::from(shared) / (a.len() as f64 * b.len() as f64).sqrt()
}

/// Newest first, one lowercased sentence per line. Return positions in source order.
#[wasm_bindgen]
pub fn rank(text: &str) -> Vec<u32> {
    let terms: Vec<_> = text.split_terminator('\n').take(80).map(bigrams).collect();
    let n = terms.len();
    if n <= 3 {
        return (0..n as u32).collect();
    }

    let mut edges = vec![0.0; n * n];
    let mut totals = vec![0.0; n];
    for i in 0..n {
        for j in i + 1..n {
            let w = similarity(&terms[i], &terms[j]);
            edges[i * n + j] = w;
            edges[j * n + i] = w;
            totals[i] += w;
            totals[j] += w;
        }
    }

    // TextRank with a recency-weighted restart. Keep summation order stable for ties.
    let prior: Vec<_> = (0..n).map(|i| 1.0 / (1.0 + i as f64 / 10.0)).collect();
    let mut scores = prior.clone();
    let mut next = vec![0.0; n];
    for _ in 0..20 {
        for (i, row) in edges.chunks_exact(n).enumerate() {
            let mut sum = 0.0;
            for (j, &weight) in row.iter().enumerate() {
                if weight != 0.0 {
                    sum += weight * scores[j] / totals[j];
                }
            }
            next[i] = 0.15 * prior[i] + 0.85 * sum;
        }
        std::mem::swap(&mut scores, &mut next);
    }

    let mut indices: Vec<_> = (0..n as u32).collect();
    indices.sort_by(|&a, &b| scores[b as usize].total_cmp(&scores[a as usize]));
    indices.truncate(3);
    indices.sort_unstable();
    indices
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pairs_do_not_cross_word_boundaries_or_repeat() {
        assert_eq!(bigrams("상담 상담!a1"), bigrams("a1 상담"));
        assert!(bigrams("가🍀나 a 1").is_empty());
    }

    #[test]
    fn keeps_original_order_and_prefers_recent_isolated_sentences() {
        assert!(rank("").is_empty());
        assert_eq!(rank("가\n나\n다\n라"), [0, 1, 2]);
        assert_eq!(rank("가\n서류 확인\n서류 제출\n나\n서류 전달"), [1, 2, 4]);
    }
}
