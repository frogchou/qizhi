use std::panic::{UnwindSafe, catch_unwind};
use std::path::Path;

#[derive(Debug)]
pub(crate) struct InvalidPdf;

// pdf-extract and its font parsers can panic on malformed ToUnicode maps.
// Keep the unwind boundary inside one document, away from database writes,
// shared state and the rest of the automatic assessment batch.
fn parse(
    extract: impl FnOnce() -> Result<String, pdf_extract::OutputError> + UnwindSafe,
) -> Result<String, InvalidPdf> {
    catch_unwind(extract)
        .map_err(|_| InvalidPdf)?
        .map_err(|_| InvalidPdf)
}

pub(crate) fn text_from_path(path: &Path) -> Result<String, InvalidPdf> {
    parse(|| pdf_extract::extract_text(path))
}

pub(crate) fn text_from_bytes(bytes: &[u8]) -> Result<String, InvalidPdf> {
    parse(|| pdf_extract::extract_text_from_mem(bytes))
}
