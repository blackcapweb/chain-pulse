// Builds the Chrome extension into dist/extension (load it via chrome://extensions → Load unpacked)
// and dist/chain-pulse-extension.zip (for the Chrome Web Store).
import { cp, rm, mkdir, readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";

const OUT = "dist/extension";
await rm("dist", { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
for (const f of ["index.html", "style.css", "app.js", "theme.js"]) await cp(f, `${OUT}/${f}`);
for (const d of ["data", "icons"]) await cp(d, `${OUT}/${d}`, { recursive: true });
for (const f of ["manifest.json", "background.js"]) await cp(`extension-src/${f}`, `${OUT}/${f}`);

// Chrome refuses inline scripts in extension pages: fail the build if one slips in.
const html = await readFile(`${OUT}/index.html`, "utf8");
if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html) || /\son[a-z]+=/i.test(html)) throw new Error("inline script in index.html");

try {
  execFileSync("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${OUT}/*' -DestinationPath 'dist/chain-pulse-extension.zip' -Force`]);
} catch {
  execFileSync("zip", ["-qr", "../chain-pulse-extension.zip", "."], { cwd: OUT });
}
console.log("built", OUT, "and dist/chain-pulse-extension.zip");
