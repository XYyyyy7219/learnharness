import fs from "node:fs";
import path from "node:path";

export function makePdf(filename, totalPages, { scanned = false, text = "Wave equation" } = {}) {
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R /Outlines 4 0 R >>",
    "",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Outlines /First 5 0 R /Last 5 0 R /Count 1 >>",
    "<< /Title (Chapter 1) /Parent 4 0 R /Dest [6 0 R /Fit] >>",
  ];
  const refs = [];
  for (let index = 0; index < totalPages; index++) {
    const page = objs.length + 1;
    refs.push(page + " 0 R");
    const coloredTiles = "8070BC".repeat(2048) + "C4E4B4".repeat(2048);
    const stream = scanned
      ? "q 360 0 0 360 50 60 cm\nBI /W 64 /H 64 /BPC 8 /CS /RGB /F /ASCIIHexDecode ID\n" + coloredTiles + ">\nEI Q"
      : "BT /F1 23 Tf 42 735 Td (" + text + " " + (index + 1) + ") Tj 0 -32 Td (E = h v; d/dx sin x = cos x) Tj ET\n0 0.3 0.8 RG 42 500 m 220 650 l 380 525 l S";
    objs.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 780] /Resources << /Font << /F1 3 0 R >> >> /Contents " + (page + 1) + " 0 R >>");
    objs.push("<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream");
  }
  objs[1] = "<< /Type /Pages /Count " + totalPages + " /Kids [" + refs.join(" ") + "] >>";
  let pdf = "%PDF-1.7\n";
  const xref = ["0000000000 65535 f \n"];
  for (const [index, object] of objs.entries()) {
    xref.push(String(pdf.length).padStart(10, "0") + " 00000 n \n");
    pdf += (index + 1) + " 0 obj\n" + object + "\nendobj\n";
  }
  const start = pdf.length;
  pdf += "xref\n0 " + xref.length + "\n" + xref.join("") +
    "trailer\n<< /Root 1 0 R /Size " + xref.length + " >>\nstartxref\n" + start + "\n%%EOF\n";
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, pdf);
}
