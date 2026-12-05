// Netlify に載せる箱（public フォルダー）をつくる道具
// 使い方：node build.cjs
// ・画面のファイルと問いのファイルだけを入れる
// ・キー、気づきと布置の頼み方、NVC のリストは入れない（代わりに「しるし」だけのファイルを入れる）
// ・本物は netlify/edge-functions/claude.js が、Netlify の中で使う

const fs = require("fs");
const path = require("path");
const out = path.join(__dirname, "public");

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);

// ① そのまま写すもの
for (const name of ["index.html", "cards.js", "small-questions.js"]) {
  fs.copyFileSync(path.join(__dirname, name), path.join(out, name));
}
for (const dir of ["css", "img"]) {
  fs.cpSync(path.join(__dirname, dir), path.join(out, dir), { recursive: true });
}

// ② 接続の情報：実証用の Firebase（shizuku-acp）。Claude のキーは空にする（空なら Netlify の係を通る）
const firebase = fs.readFileSync(path.join(__dirname, "firebase-acp.js"), "utf8");
fs.writeFileSync(path.join(out, "config.js"), firebase + '\nexport const claudeKey = "";\n');

// ③ しるしだけのファイル（本物は Netlify の係の中）
fs.writeFileSync(path.join(out, "nvc-lists.js"),
  'export const needsList = ["@@needs"];\nexport const feelingsMet = [];\nexport const feelingsUnmet = [];\n');
fs.writeFileSync(path.join(out, "journey-prompt.js"),
  'export const journeyModel = "claude-sonnet-5-5";\nexport function journeyLetter() { return "@@journey"; }\n');
fs.writeFileSync(path.join(out, "constellation-prompt.js"), [
  'export const constellationModel = "claude-sonnet-5-5";',
  'export function constellationLetter(storiesText, no) { return "@@constellation:" + no + "@@" + storiesText; }',
  'export function constellationText(answers) { return "@@CT@@" + JSON.stringify(answers) + "@@/CT@@"; }',
  'export const constellationRules = "@@constellationRules";',
  ""
].join("\n"));

// ④ 念のため：キーや頼み方が、箱に入っていないか確かめる
const secret = fs.readFileSync(path.join(__dirname, "config.js"), "utf8").match(/claudeKey\s*=\s*"([^"]+)"/);
const words = ["sk-ant-", "【イノチAIの姿勢】", "反復するモチーフ", "quote をそのままくり返さない"];
if (secret) words.push(secret[1]);
function check(dir) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) { check(p); continue; }
    if (!/\.(html|js|css)$/.test(f)) continue;
    const text = fs.readFileSync(p, "utf8");
    for (const w of words) {
      if (text.includes(w)) throw new Error("載せてはいけないものが入っています：" + p);
    }
  }
}
check(out);
console.log("public をつくりました（キー・頼み方・NVC のリストは入っていません）");
