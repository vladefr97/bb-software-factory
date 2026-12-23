import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { board, git, write, read } from "../board.ts";
function setup(ctx) {
  const root = mkdtempSync(join(tmpdir(), "factory-"));
  ctx.after(() => rmSync(root, { recursive: true, force: true }));
  return board(root);
}
const data = { title: "Сброс таймера", body: "25:00", repos: {}, auto: false };
test("Updates from an editor invalidate stale drafts", async (ctx) => {
  const db = setup(ctx),
    t = db.add(data);
  await db.prepare(t);
  write(db.path(t), read(db.path(t)).replace('"Backlog"', '"Review"'));
  assert.equal(db.tasks(true)[0].stage, "Review");
  assert.match(read(join(db.root, "backlog/README.md")), /Review/);
  assert.throws(() => db.save(t), /изменился/);
  assert.equal(db.add(data).id, "SF-002");
});
test("Reject paths outside clones", (ctx) =>
  assert.throws(() => setup(ctx).add({ ...data, repos: { "../x": "Local" } })));
test("Retry preserves worktree edits, local commits survive cleanup", async (ctx) => {
  const db = setup(ctx),
    base = join(db.src, "timer");
  await git(db.src, "init", "-b", "main", "timer");
  const commit = (dir) =>
    git(
      dir,
      "-c",
      "user.name=Demo",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--allow-empty",
      "-m",
      "Demo",
    );
  await commit(base);
  const t = db.add({ ...data, repos: { timer: "Local" } });
  await db.prepare(t);
  const dir = join(dirname(db.path(t)), "timer");
  write(join(dir, "file"), "test");
  await db.prepare(t);
  await assert.rejects(db.archive(t), /изменения/);
  await git(dir, "add", "file");
  await commit(dir);
  await assert.rejects(db.archive(t), /локальная/);
  assert.ok(existsSync(dir));
  await git(base, "merge", "--ff-only", db.branch(t));
  await db.archive(t);
  db.save(t);
  assert.ok(!existsSync(dir));
  assert.equal(db.tasks()[0].archived, true);
});
test("Retro adds one lesson per task", async (ctx) => {
  const db = setup(ctx),
    t = db.add(data);
  t.owner = "developer";
  await db.prepare(t);
  write(join(dirname(db.path(t)), "RETRO.md"), "Память: Тест");
  db.retro(t);
  db.retro(t);
  assert.equal(
    db
      .profiles()
      .find((a) => a.key === "developer")
      .memory.match(/Тест/g).length,
    1,
  );
});
