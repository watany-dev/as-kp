use worker::*;

pub async fn handle(_req: Request, _ctx: RouteContext<()>) -> Result<Response> {
    Response::from_json(&serde_json::json!({
        "status": "ok",
        "model": "@cf/openai/whisper"
    }))
}
