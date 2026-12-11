import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const dist = path.join(root, "dist");
mkdirSync(dist, { recursive: true });
for (const name of ["manifest.json", "LICENSE"]) {
	copyFileSync(path.join(root, name), path.join(dist, name));
}
for (const name of ["main.js", "backend.cjs", "styles.css"]) {
	copyFileSync(path.join(root, "src", name), path.join(dist, name));
}
