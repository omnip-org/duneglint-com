use app::App;
use axum::{
    Router,
    http::{StatusCode, header},
    response::IntoResponse,
};
use leptos::prelude::*;
use leptos_axum::{LeptosRoutes, generate_route_list};
use leptos_meta::MetaTags;
use tower_service::Service;

#[worker::event(fetch)]
async fn fetch(
    req: worker::HttpRequest,
    env: worker::Env,
    _ctx: worker::Context,
) -> worker::Result<axum::http::Response<axum::body::Body>> {
    let bindings = api::Bindings::new(env);

    if req.uri().path().starts_with("/api/") {
        let ip = req
            .headers()
            .get("CF-Connecting-IP")
            .and_then(|value| value.to_str().ok())
            .unwrap_or("local");
        let outcome = bindings.rate_limiter()?.limit(format!("api:{ip}")).await?;

        if !outcome.success {
            return Ok((
                StatusCode::TOO_MANY_REQUESTS,
                [(header::CACHE_CONTROL, "no-store")],
                "Too many requests",
            )
                .into_response());
        }
    }

    let mut router = router(bindings);
    Ok(router.call(req).await?)
}

fn router(bindings: api::Bindings) -> Router {
    let conf = get_configuration(None).unwrap();
    let leptos_options = conf.leptos_options;
    let routes = generate_route_list(App);

    Router::new()
        .leptos_routes_with_context(
            &leptos_options,
            routes,
            move || provide_context(bindings.clone()),
            {
                let leptos_options = leptos_options.clone();
                move || shell(leptos_options.clone())
            },
        )
        .with_state(leptos_options)
}

fn shell(options: LeptosOptions) -> impl IntoView {
    view! {
        <!DOCTYPE html>
        <html lang="en">
            <head>
                <meta charset="utf-8"/>
                <meta name="viewport" content="width=device-width, initial-scale=1"/>
                <AutoReload options=options.clone()/>
                <HydrationScripts options/>
                <MetaTags/>
            </head>
            <body>
                <App/>
            </body>
        </html>
    }
}
