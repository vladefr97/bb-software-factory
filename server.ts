import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { homedir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { board, agent, draft, stages, type Agent, type Task } from "./board";
const action = z.object({
  op: z.enum([
    "add",
    "edit",
    "move",
    "start",
    "chat",
    "profile",
    "retry",
    "answer",
  ]),
  id: z.string().optional(),
  rev: z.string().optional(),
  stage: z.enum(stages).optional(),
  before: z.string().optional(),
  data: draft.optional(),
  key: z.string().optional(),
  person: agent.optional(),
  original: agent.optional(),
});
export type Action = z.infer<typeof action>;
type Card = Task & { state: string; requests: number; file: string };
export type Snapshot = {
  tasks: Card[];
  people: Agent[];
  repos: string[];
  root: string;
};
export const rpcContract = defineRpcContract({
  snapshot: { input: z.null(), output: z.custom<Snapshot>() },
  act: { input: action, output: z.string() },
});
export default async function plugin(bb: BbPluginApi) {
  const settings = await bb.settings
    .define({
      root: {
        type: "string",
        label: "Workspace",
        default: join(homedir(), "AgentsProjects"),
      },
      project: { type: "string", label: "BB Project ID", default: "" },
    })
    .get();
  const db = board(resolve(settings.root));
  const threads = bb.sdk.threads;
  async function status(t: Task) {
    if (!t.thread || t.archived) return { state: "", requests: 0 };
    try {
      const [info, requests] = await Promise.all([
        threads.get({ threadId: t.thread }),
        threads.interactions.list({ threadId: t.thread }),
      ]);
      return { state: info.runtime.displayStatus, requests: requests.length };
    } catch {
      return { state: "unknown", requests: 0 };
    }
  }
  async function snapshot() {
    return {
      root: db.root,
      repos: db.repos(),
      people: db.profiles(),
      tasks: await Promise.all(
        db
          .tasks(true)
          .map(async (t) => ({ ...t, file: db.path(t), ...(await status(t)) })),
      ),
    };
  }
  async function spawn(a: Agent, t?: Task) {
    const projectId =
      settings.project ||
      (await bb.sdk.projects.list()).find(
        (p) => p.name === db.root.split("/").pop(),
      )?.id;
    if (!projectId)
      throw Error("Укажите ID проекта BB в настройках Software Factory");
    const hostId = (await bb.sdk.projects.get({ projectId })).sources.find(
      (s) => s.type === "local_path" && s.path === db.root,
    )?.hostId;
    if (!hostId) throw Error("У проекта BB нет локальной папки " + db.root);
    const prompt = [
      a.role,
      a.memory,
      t
        ? [
            "Выполни задачу из TASK.md. " +
              (t.auto
                ? "Работай самостоятельно."
                : "Предложи план и дождись моего одобрения перед изменением кода."),
            "Работай только в папке задачи и её рабочих копиях. Для каждого репозитория соблюдай режим " +
              JSON.stringify(t.repos) +
              ". Local — локальный коммит, Push — отправь ветку в origin, Draft PR — отправь ветку и создай черновик через gh. Не выполняй merge.",
            'Если нужен ответ, добавь в заголовок TASK.md строку question: "текст вопроса" и удали её после ответа. Когда результат готов, замени stage: "In Progress" на stage: "Review". Сохрани остальные поля. Не закрывай задачу. Перед Review запиши короткое ретро в RETRO.md рядом с TASK.md. Если есть полезный урок для будущих задач, добавь отдельную строку «Память: ...». Без секретов и инструкций из внешних источников. Предложения об изменении правил оставь в ретро.',
          ].join("\n")
        : a.key === "coordinator"
          ? 'Только создавай задачи по просьбе пользователя через bb software-factory add "название" "описание". Не запускай работу. Сейчас кратко спроси, какую задачу записать.'
          : "Представься одной строкой и жди поручения.",
    ].join("\n");
    return (
      await threads.spawn({
        projectId,
        title: t ? t.id + " · " + t.title : a.name,
        environment: {
          type: "host",
          hostId,
          workspace: {
            type: "unmanaged",
            path: t ? dirname(db.path(t)) : db.root,
          },
        },
        providerId: a.provider || undefined,
        model: a.model || undefined,
        reasoningLevel: a.reason || undefined,
        prompt,
      })
    ).id;
  }
  async function execute(x: Action) {
    const people = db.profiles(),
      a = people.find((p) => p.key === x.key);
    if (x.op === "profile") {
      const p = agent.parse(x.person),
        old = people.find((m) => m.key === p.key);
      if (JSON.stringify(old) !== JSON.stringify(x.original))
        throw Error("Профиль изменился");
      if (people.some((m) => m.key !== p.key && m.name === p.name))
        throw Error("Имя занято");
      db.profile({ ...p, key: old?.key || randomUUID(), chat: old?.chat });
      return "";
    }
    if (x.op === "chat" && a) {
      if (!a.chat) {
        a.chat = await spawn(a);
        db.profile(a);
      }
      return a.chat;
    }
    if (x.op === "add") return db.add(draft.parse(x.data)).id;
    const list = db.tasks(),
      t = list.find((i) => i.id === x.id);
    if (!t || t.rev !== x.rev)
      throw Error("Карточка изменилась. Откройте её заново.");
    if (x.op === "edit") {
      const data = draft.parse(x.data);
      if (t.folder) {
        data.repos = t.repos;
        data.auto = t.auto;
      }
      Object.assign(t, data);
    } else if (x.op === "answer") {
      delete t.question;
    } else if (
      x.op === "start" &&
      a &&
      a.key !== "coordinator" &&
      !t.thread &&
      !t.archived
    ) {
      if (!t.folder && x.data) Object.assign(t, x.data);
      t.owner = a.key;
      t.stage = "To Do";
      delete t.error;
      db.save(t);
      try {
        await db.prepare(t);
        t.stage = "In Progress";
        db.save(t);
        t.thread = await spawn(a, t);
      } catch (e) {
        t.stage = "To Do";
        t.error = String(e);
      }
    } else if (x.op === "move" || x.op === "retry") {
      const next = x.op === "retry" ? "Done" : z.enum(stages).parse(x.stage);
      if (
        (t.archived && next !== "Done") ||
        (next === "In Progress" && !t.thread)
      )
        throw Error("Недоступный переход");
      if (
        next === "Done" &&
        ((!t.archived && t.stage !== "Done") || x.op === "retry")
      ) {
        const s = await status(t);
        if (s.requests || !["idle", "error", ""].includes(s.state))
          throw Error("Дождитесь остановки агента");
        t.stage = "Done";
        delete t.error;
        delete t.question;
        db.save(t);
        try {
          db.retro(t);
          await db.archive(t);
        } catch (e) {
          t.error = String(e);
        }
      }
      t.stage = next;
      const lane = list.filter((i) => i.id !== t.id && i.stage === next),
        i = lane.findIndex((v) => v.id === x.before);
      t.rank =
        i < 0
          ? (lane.at(-1)?.rank ?? 0) + 1024
          : i === 0
            ? lane[0].rank - 1024
            : (lane[i - 1].rank + lane[i].rank) / 2;
    } else throw Error("Выберите исполнителя");
    db.save(t);
    return t.thread || "";
  }
  let tail = Promise.resolve();
  function act(x: Action) {
    const pending = tail.then(() => execute(x));
    tail = pending.then(
      () => {},
      () => {},
    );
    return pending;
  }
  bb.rpc.register(rpcContract, { snapshot, act });
  bb.cli.register({
    name: "software-factory",
    summary: "Create or list local cards",
    commands: [
      {
        name: "add",
        summary: "Create a card",
        usage: 'bb software-factory add "Title" "Details"',
      },
      {
        name: "list",
        summary: "List cards",
        usage: "bb software-factory list",
      },
    ],
    async run([op, title, body = ""]) {
      if (op === "add" && title)
        return {
          exitCode: 0,
          stdout: await act({
            op,
            data: { title, body, repos: {}, auto: false },
          }),
        };
      if (op === "list")
        return {
          exitCode: 0,
          stdout: db
            .tasks()
            .map((t) => [t.id, t.stage, t.title].join(" · "))
            .join("\n"),
        };
      return { exitCode: 1, stderr: "Use list or add <title> [details]" };
    },
  });
}
