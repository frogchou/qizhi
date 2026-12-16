use std::fmt::Write;

use qizhi_desktop_lib::{
    jev::extract_value_text, openai::content::extract_summary_text_from_bytes,
};

// One page using a Type1 font. Keep the byte offsets and stream lengths correct
// so extraction reaches the font map instead of rejecting the PDF container.
fn pdf_with_font_map(cmap: &str) -> Vec<u8> {
    let page = "BT /F1 12 Tf 10 20 Td (A) Tj ET";
    let objects = [
        "<< /Type /Catalog /Pages 2 0 R >>".to_owned(),
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_owned(),
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>".to_owned(),
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 6 0 R >>".to_owned(),
        format!("<< /Length {} >>\nstream\n{page}\nendstream", page.len()),
        format!("<< /Length {} >>\nstream\n{cmap}\nendstream", cmap.len()),
    ];
    let mut pdf = "%PDF-1.4\n".to_owned();
    let mut xref = "xref\n0 7\n0000000000 65535 f \n".to_owned();
    for (i, object) in objects.iter().enumerate() {
        writeln!(xref, "{:010} 00000 n ", pdf.len()).unwrap();
        writeln!(pdf, "{} 0 obj\n{object}\nendobj", i + 1).unwrap();
    }
    let offset = pdf.len();
    write!(
        pdf,
        "{xref}trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n{offset}\n%%EOF\n"
    )
    .unwrap();
    pdf.into_bytes()
}

#[test]
fn truncated_font_range_does_not_interrupt_the_next_document() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("document.pdf");
    let broken = pdf_with_font_map("1 beginbfrange <41> <41>");
    std::fs::write(&path, &broken).unwrap();
    assert_eq!(extract_value_text(&path).unwrap_err(), "无法解析文档文本。");
    assert_eq!(
        extract_summary_text_from_bytes(&broken, "pdf").unwrap_err(),
        "无法解析 PDF 文本。"
    );

    let good = pdf_with_font_map("1 beginbfrange <41> <41> <0041> endbfrange");
    std::fs::write(&path, &good).unwrap();
    assert_eq!(extract_value_text(&path).unwrap(), "A");
    assert_eq!(extract_summary_text_from_bytes(&good, "pdf").unwrap(), "A");
}
