/// Public application builds do not enable external hosted-source downloads.
pub(crate) async fn download(_source: &str, _reference: &str) -> Result<Vec<u8>, String> {
    Err("Public Runner attachment downloads are unavailable in this build.".into())
}
