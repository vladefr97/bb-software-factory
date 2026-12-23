import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
const run = (bin, ...args) =>
  execFileSync(bin, args, { encoding: "utf8" }).trim();
const root = JSON.parse(
  run("bb", "plugin", "rpc", "call", "software-factory", "snapshot", "--json"),
).root;
const dir = join(root, "original_repos", "orbit-demo");
const git = (...args) => run("git", "-C", dir, ...args);
if (!existsSync(dir)) {
  mkdirSync(dir);
  git("init", "-b", "main");
  writeFileSync(
    join(dir, "index.html"),
    `<!doctype html><html lang="ru"><meta charset="utf-8"><title>Orbit · Фокус</title>
<style>body{display:grid;place-items:center;min-height:100vh;margin:0;background:#101021;color:white;font:18px system-ui}main{text-align:center}output{display:grid;place-items:center;border:8px solid #aa96ff;border-radius:50%;width:320px;height:320px;font-size:80px;font-variant-numeric:tabular-nums;margin:32px}button{background:#a994ff;color:#160f32;border:none;padding:14px 36px;border-radius:32px;font-size:18px;cursor:pointer}</style>
<main><h1>Orbit</h1><output>25:00</output><button>Начать</button></main>
<script>
let remaining=1500, timer
const button=document.querySelector("button"), display=document.querySelector("output")
function pause(){clearInterval(timer);timer=null;button.textContent="Начать"}
button.onclick=()=>{
if(timer)return pause()
if(!remaining)remaining=1500
button.textContent="Пауза"
timer=setInterval(()=>{
remaining--
display.textContent=[Math.floor(remaining/60),remaining%60].map(n=>String(n).padStart(2,"0")).join(":")
if(!remaining)pause()
},1000)
}
</script></html>`,
  );
  git("add", "index.html");
  git(
    "-c",
    "user.name=Orbit",
    "-c",
    "user.email=orbit@example.invalid",
    "commit",
    "-m",
    "Start focus timer",
  );
} else if (
  !existsSync(join(dir, ".git")) ||
  !existsSync(join(dir, "index.html")) ||
  git("remote")
)
  throw Error("orbit-demo already exists. Use a clean workspace.");
const rpc = (op, data) =>
  JSON.parse(
    execFileSync(
      "bb",
      [
        "plugin",
        "rpc",
        "call",
        "software-factory",
        op,
        "--json",
        "--input-file",
        "/dev/stdin",
      ],
      { input: JSON.stringify(data), encoding: "utf8" },
    ),
  );
for (const [i, [title, body]] of [
  [
    "Вернуть таймер к 25 минутам",
    "Добавь кнопку «Сброс» в index.html. Она останавливает отсчёт и возвращает 25:00. Проверь сценарии паузы и повторного запуска. Используй только локальные средства без зависимостей.",
  ],
  [
    "Добавить режим короткого отдыха",
    "Предложи переключение между 25 минутами фокуса и 5 минутами отдыха.",
  ],
  [
    "Показать прогресс на кольце",
    "Пусть кольцо показывает оставшуюся долю времени.",
  ],
  ["Добавить светлую тему", "Учти системные настройки и выбор пользователя."],
  ["Сохранять историю сессий", "Покажи число завершённых сессий за сегодня."],
  [
    "Управлять таймером с клавиатуры",
    "Пробел запускает или приостанавливает отсчёт.",
  ],
].entries()) {
  if (rpc("snapshot", null).tasks.some((t) => t.title === title)) continue;
  const id = rpc("act", {
    op: "add",
    data: { title, body, auto: i === 0, repos: { "orbit-demo": "Local" } },
  });
  if (i < 3) {
    const t = rpc("snapshot", null).tasks.find((t) => t.id === id);
    rpc("act", { op: "move", id, rev: t.rev, stage: "To Do" });
  }
  console.log(id, title);
}
