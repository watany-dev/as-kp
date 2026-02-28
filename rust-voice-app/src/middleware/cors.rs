use worker::Headers;

pub fn apply_headers(headers: &mut Headers) {
    let _ = headers.set("Access-Control-Allow-Origin", "*");
    let _ = headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    let _ = headers.set(
        "Access-Control-Allow-Headers",
        "Content-Type, X-Chunk-Index, X-Source-Language",
    );
}

pub fn apply_preflight(headers: &mut Headers) {
    apply_headers(headers);
    let _ = headers.set("Access-Control-Max-Age", "86400");
}
