use leptos::{prelude::*, task::spawn_local};

use crate::server_functions::say_hello;

#[component]
pub fn ShowDataFromApi() -> impl IntoView {
    let (value, set_value) = signal(String::new());
    let (counter, set_counter) = signal(0);

    let on_click = move |_| {
        spawn_local(async move {
            match say_hello(counter.get()).await {
                Ok(message) => {
                    set_value.set(message);
                    set_counter.update(|value| *value += 1);
                }
                Err(error) => set_value.set(format!("API error: {error}")),
            }
        });
    };

    view! {
        <div>
            <button on:click=on_click>"What does the API say?"</button>
            <p>{move || value.get()}</p>
        </div>
    }
}
