/// Request-scoped access to the bindings configured in wrangler.toml.
#[derive(Clone)]
pub struct Bindings {
    env: worker::Env,
}

impl Bindings {
    pub fn new(env: worker::Env) -> Self {
        Self { env }
    }

    pub fn db(&self) -> worker::Result<worker::D1Database> {
        self.env.d1("DB")
    }

    pub fn bucket(&self) -> worker::Result<worker::Bucket> {
        self.env.bucket("BUCKET")
    }

    pub fn kv(&self) -> worker::Result<worker::kv::KvStore> {
        self.env.kv("KV")
    }

    pub fn rate_limiter(&self) -> worker::Result<worker::RateLimiter> {
        self.env.rate_limiter("RATE_LIMITER")
    }
}

pub async fn say_hello(num: i32) -> String {
    format!("Hello from the API!!! I got {num}")
}
