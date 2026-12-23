import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  readdirSync,
  realpathSync,
  lstatSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID, createHash } from "node:crypto";
import { z } from "zod";
export const stages = [
  "Backlog",
  "To Do",
  "In Progress",
  "Review",
  "Done",
] as const;
const repo = z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/);
export const agent = z.object({
  key: repo,
  name: z.string().trim().min(1),
  role: z.string(),
  memory: z.string(),
  provider: z.string(),
  model: z.string(),
  reason: z.string(),
  chat: z.string().optional(),
});
export const draft = z.object({
  title: z
    .string()
    .trim()
    .min(1)
    .max(180)
    .regex(/^[^\n\r]+$/),
  body: z.string(),
  repos: z.record(repo, z.enum(["Local", "Push", "Draft PR"])),
  auto: z.boolean(),
});
const meta = draft.omit({ body: true, title: true }).extend({
  id: z.string().regex(/^SF-\d+$/),
  stage: z.enum(stages),
  folder: z
    .string()
    .regex(/^SF-\d+(-[a-z0-9а-яё-]+)?$/)
    .optional(),
  thread: z.string().optional(),
  owner: repo.optional(),
  error: z.string().optional(),
  question: z.string().optional(),
  rank: z.number(),
  archived: z.boolean().optional(),
});
export type Task = z.infer<typeof meta> & {
  title: string;
  body: string;
  rev: string;
};
export type Agent = z.infer<typeof agent>;
export function read(file: string) {
  return readFileSync(file, "utf8");
}
export function write(file: string, data: string) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = file + "." + randomUUID();
  writeFileSync(tmp, data, { flag: "wx" });
  renameSync(tmp, file);
}
export async function git(cwd: string, ...args: string[]) {
  return (
    await promisify(execFile)("git", args, {
      cwd,
      timeout: 60000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    })
  ).stdout.trim();
}
export function board(root: string) {
  const src = join(root, "original_repos"),
    back = join(root, "backlog/tasks"),
    agents = join(root, ".software-factory/agents");
  for (const dir of [
    src,
    back,
    agents,
    join(root, "workspace"),
    join(root, "workspace-archive"),
  ])
    mkdirSync(dir, { recursive: true });
  const path = (t: Task) =>
    t.folder
      ? join(
          root,
          t.archived ? "workspace-archive" : "workspace",
          t.folder,
          "TASK.md",
        )
      : join(back, t.id + ".md");
  function profiles() {
    return readdirSync(agents)
      .filter(
        (k) =>
          repo.safeParse(k).success &&
          existsSync(join(agents, k, "profile.json")),
      )
      .map((k) => {
        const dir = join(agents, k);
        return agent.parse({
          ...JSON.parse(read(join(dir, "profile.json"))),
          key: k,
          role: read(join(dir, "SOUL.md")),
          memory: read(join(dir, "MEMORY.md")),
        });
      });
  }
  function profile(a: Agent) {
    const { key, role, memory, ...info } = agent.parse(a),
      dir = join(agents, key);
    mkdirSync(join(dir, "history"), { recursive: true });
    write(join(dir, "SOUL.md"), role);
    write(join(dir, "MEMORY.md"), memory);
    write(join(dir, "profile.json"), JSON.stringify(info));
  }
  for (const [key, name, role] of [
    [
      "coordinator",
      "Координатор",
      "Помогай формулировать задачи и создавать карточки в бэклоге.",
    ],
    [
      "developer",
      "Разраб",
      "Реализуй задачи, проверяй результат и объясняй, что удалось проверить.",
    ],
  ]) {
    if (!existsSync(join(agents, key)))
      profile({
        key,
        name,
        role,
        memory: "",
        provider: "",
        model: "",
        reason: "",
      });
  }
  function parse(raw: string) {
    const match = raw.match(
      /^---\r?\n([\s\S]*?)\r?\n---\r?\n# (.+)\r?\n([\s\S]*)$/,
    );
    if (!match) throw Error("Проверьте заголовок Markdown");
    const fields = Object.fromEntries(
      match[1].split(/\r?\n/).map((line) => {
        const n = line.indexOf(":");
        return [line.slice(0, n), JSON.parse(line.slice(n + 1))];
      }),
    );
    return {
      ...meta.parse(fields),
      title: match[2],
      body: match[3].trim(),
      rev: createHash("sha256").update(raw).digest("hex"),
    };
  }
  function tasks(sync = false) {
    let changed = false;
    const result = readdirSync(back)
      .filter((f) => /^SF-\d+\.md$/.test(f))
      .map((f) => {
        try {
          const b = parse(read(join(back, f)));
          const t = b.folder ? parse(read(path(b))) : b;
          if (
            t.id + ".md" !== f ||
            t.folder !== b.folder ||
            t.archived !== b.archived
          )
            throw Error("Несовпадение идентификаторов");
          if (sync && t.folder && t.stage !== b.stage) {
            const file = join(back, f);
            const raw = read(file);
            if (parse(raw).rev === b.rev) {
              write(
                file,
                raw.replace(
                  /^stage: .*$/m,
                  "stage: " + JSON.stringify(t.stage),
                ),
              );
              changed = true;
            }
          }
          return t;
        } catch (e) {
          throw Error(f + ": " + String(e));
        }
      })
      .sort((a, b) => a.rank - b.rank);
    if (changed) indexTasks(result);
    return result;
  }
  function save(t: Task) {
    const { title, body, rev, ...info } = t;
    const header =
      "---\n" +
      Object.entries(meta.parse(info))
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => k + ": " + JSON.stringify(v))
        .join("\n") +
      "\n---\n";
    const file = path(t),
      index = join(back, t.id + ".md");
    if (existsSync(file) && parse(read(file)).rev !== rev)
      throw Error("Файл изменился. Откройте свежую версию.");
    write(file, header + "# " + title + "\n\n" + body.trim() + "\n");
    t.rev = parse(read(file)).rev;
    if (t.folder)
      write(
        index,
        header + "# " + title + "\n\n" + parse(read(index)).body + "\n",
      );
    indexTasks(tasks());
    return t;
  }
  function indexTasks(list: Task[]) {
    write(
      join(root, "backlog/README.md"),
      "# Software Factory\n\n" +
        list
          .map(
            (x) =>
              "- [" +
              x.id +
              "](tasks/" +
              x.id +
              ".md) · " +
              x.stage +
              " · " +
              x.title +
              (x.folder
                ? " [TASK](../" +
                  (x.archived ? "workspace-archive" : "workspace") +
                  "/" +
                  x.folder +
                  "/TASK.md)"
                : ""),
          )
          .join("\n") +
        "\n",
    );
  }
  function retro(t: Task) {
    if (!t.folder || !t.owner) return;
    const dir = join(agents, t.owner),
      file = join(dir, "history", t.id + ".md"),
      notes = join(dirname(path(t)), "RETRO.md");
    if (existsSync(file)) return;
    const text =
      existsSync(notes) && !lstatSync(notes).isSymbolicLink()
        ? read(notes).trim().slice(0, 2000)
        : "Нет новых рекомендаций.";
    const stamp = new Date().toISOString().slice(0, 10);
    const memory = join(dir, "MEMORY.md"),
      lesson = text.match(/^Память: (.{1,350})$/m)?.[1];
    if (lesson && !read(memory).includes(lesson))
      write(
        memory,
        read(memory).trimEnd() + "\n- " + lesson + " (" + t.id + ")\n",
      );
    write(
      file,
      "# " + t.id + " · " + stamp + "\n\n" + t.title + "\n\n" + text + "\n",
    );
  }
  function add(data: z.infer<typeof draft>) {
    const list = tasks(),
      num = Math.max(0, ...list.map((t) => Number(t.id.slice(3)))) + 1;
    return save({
      ...draft.parse(data),
      id: "SF-" + String(num).padStart(3, "0"),
      rank: Date.now(),
      rev: "",
      stage: "Backlog",
    });
  }
  function repos() {
    return readdirSync(src).filter(
      (n) => repo.safeParse(n).success && existsSync(join(src, n, ".git")),
    );
  }
  const branch = (t: Task) => "sf/" + t.folder!.slice(3);
  async function prepare(t: Task) {
    if (!t.folder) {
      const slug = t.title
        .toLowerCase()
        .replace(/[^a-z0-9а-яё]+/g, "-")
        .slice(0, 44)
        .replace(/^-|-$/g, "");
      t.folder = t.id + (slug ? "-" + slug : "");
      if (existsSync(dirname(path(t)))) {
        delete t.folder;
        throw Error("Каталог задачи занят");
      }
      save(t);
    }
    for (const name of Object.keys(t.repos)) {
      if (!repos().includes(name)) throw Error("Нет клона " + name);
      const base = join(src, name),
        dest = join(dirname(path(t)), name),
        ref = branch(t);
      if (existsSync(dest)) {
        if (
          lstatSync(dest).isSymbolicLink() ||
          (await git(dest, "branch", "--show-current")) !== ref ||
          realpathSync(
            await git(
              dest,
              "rev-parse",
              "--path-format=absolute",
              "--git-common-dir",
            ),
          ) !== realpathSync(join(base, ".git"))
        )
          throw Error("Рабочая копия занята");
        continue;
      }
      let start = "HEAD";
      if ((await git(base, "remote")).split("\n").includes("origin")) {
        await git(base, "fetch", "origin");
        start = await git(
          base,
          "symbolic-ref",
          "--short",
          "refs/remotes/origin/HEAD",
        );
      }
      const exists = await git(base, "branch", "--list", ref);
      await git(
        base,
        "worktree",
        "add",
        ...(exists ? [dest, ref] : ["-b", ref, dest, start]),
      );
    }
  }
  async function archive(t: Task) {
    if (!t.folder || t.archived) return;
    const dir = dirname(path(t)),
      target = join(root, "workspace-archive", t.folder);
    if (lstatSync(dir).isSymbolicLink()) throw Error("Проверьте путь задачи");
    if (existsSync(target)) throw Error("Архив занят");
    const names = Object.keys(t.repos);
    for (const entry of readdirSync(dir, { withFileTypes: true }))
      if (
        entry.isSymbolicLink() ||
        (entry.isDirectory() &&
          ![...names, "docs", "artifacts"].includes(entry.name))
      )
        throw Error("Проверьте " + entry.name);
    for (const name of names) {
      const base = join(src, name),
        dest = join(dir, name);
      if (!existsSync(dest)) continue;
      if (
        realpathSync(
          await git(
            dest,
            "rev-parse",
            "--path-format=absolute",
            "--git-common-dir",
          ),
        ) !== realpathSync(join(base, ".git")) ||
        (await git(dest, "branch", "--show-current")) !== branch(t) ||
        (await git(
          dest,
          "status",
          "--porcelain",
          "--ignored",
          "--untracked-files=all",
        ))
      )
        throw Error("Проверьте изменения в " + name);
      const head = await git(dest, "rev-parse", "HEAD");
      const main = await git(
        base,
        "symbolic-ref",
        "--short",
        "refs/remotes/origin/HEAD",
      ).catch(async () =>
        (await git(base, "branch", "--list", "main")) ? "main" : "master",
      );
      const merged = await git(
        base,
        "merge-base",
        "--is-ancestor",
        head,
        main,
      ).then(
        () => true,
        () => false,
      );
      if (
        !merged &&
        (!(await git(base, "remote")).split("\n").includes("origin") ||
          !(
            await git(base, "ls-remote", "origin", "refs/heads/" + branch(t))
          ).startsWith(head + "\t"))
      )
        throw Error("Сохранена локальная ветка " + name);
    }
    for (const name of names)
      if (existsSync(join(dir, name)))
        await git(join(src, name), "worktree", "remove", join(dir, name));
    if (parse(read(path(t))).rev !== t.rev) throw Error("Файл изменился");
    renameSync(dir, target);
    t.archived = true;
  }
  return {
    root,
    src,
    retro,
    profiles,
    profile,
    tasks,
    save,
    add,
    repos,
    prepare,
    archive,
    path,
    branch,
  };
}
