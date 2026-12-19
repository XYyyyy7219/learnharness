import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const pdf = path.join(root, "node_modules/pdfjs-dist");
const output = path.join(root, "dist");
const assets = path.join(output, "assets");
await fs.mkdir(assets, { recursive: true });
for (const dir of [output, assets]) {
  if ((await fs.lstat(dir)).isSymbolicLink()) throw new Error("构建目录不能是文件链接。");
}
for (const src of ["reader.js", "file-source.js", "citations.js", "regions.js"]) await fs.copyFile(path.join(root, "src", src), path.join(assets, src));
for (const src of ["main.js", "backend.cjs"]) await fs.copyFile(path.join(root, "src", src), path.join(output, src));
await fs.copyFile(path.join(root, "manifest.json"), path.join(output, "manifest.json"));
await fs.copyFile(path.join(root, "LICENSE"), path.join(output, "LICENSE"));
for (const [source, target] of [
  ["build/pdf.min.mjs", "pdf.js"], ["build/pdf.worker.min.mjs", "pdf.worker.js"],
  ["web/pdf_viewer.mjs", "pdf_viewer.js"], ["LICENSE", "PDF.js-LICENSE.txt"],
]) {
  await fs.copyFile(path.join(pdf, source), path.join(assets, target));
}
for (const dir of ["cmaps", "iccs", "standard_fonts", "wasm"]) {
  await fs.cp(path.join(pdf, dir), path.join(assets, dir), { recursive: true });
}
await fs.cp(path.join(pdf, "web/images"), path.join(assets, "images"), { recursive: true });
const upstream = await fs.readFile(path.join(pdf, "web/pdf_viewer.css"), "utf8");
const css = await fs.readFile(path.join(root, "src/reader.css"), "utf8");
const scoped = upstream.replaceAll(":root", ":scope").replaceAll("url(images/", "url(assets/images/");
await fs.writeFile(path.join(output, "reader.css"), "@scope (.pdf-reader) {\n" + scoped + "\n}\n" + css);
