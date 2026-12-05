use leptos::prelude::*;

#[server(SayHello)]
pub async fn say_hello(num: i32) -> Result<String, ServerFnError> {
    Ok(api::say_hello(num).await)
}
