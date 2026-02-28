use worker::*;

mod handlers;
mod middleware;
mod models;

#[event(fetch)]
async fn fetch(req: Request, env: Env, _ctx: Context) -> Result<Response> {
    console_error_panic_hook::set_once();

    let router = Router::new();

    router
        .get_async("/health", handlers::health::handle)
        .post_async("/api/transcribe", |req, ctx| async move {
            let mut response = handlers::transcribe::handle(req, ctx).await?;
            middleware::cors::apply_headers(response.headers_mut());
            Ok(response)
        })
        .options("/api/transcribe", |_req, _ctx| {
            let mut headers = Headers::new();
            middleware::cors::apply_preflight(&mut headers);
            Ok(Response::empty()?.with_status(204).with_headers(headers))
        })
        .run(req, env)
        .await
}
