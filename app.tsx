import { useEffect, useState, useRef } from "react";
import {
  definePluginApp,
  ThreadChat,
  useRpc,
  experimental_Icon as Icon,
} from "@get-bb/plugin-sdk/app";
import type { Action, Snapshot, rpcContract } from "./server";
import type { Agent } from "./board";
import "./app.css";
type Card = Snapshot["tasks"][number];
const lanes = ["Backlog", "To Do", "In Progress", "Review", "Done"] as const;
const colors = ["#9ca8bd", "#57afff", "#f7ae4c", "#ad8aff", "#43c8a0"];
const tabs = ["Доска", "Входящие", "Координатор", "Команда"];
const icons = ["Columns3", "Inbox", "MessagesSquare", "Users"];
function Bot({ purple = false, size = 24 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      style={{ flexShrink: 0, color: purple ? "#b69aff" : "#4bd6be" }}
      aria-hidden
    >
      <path
        d="M32 9v9M9 33H4v9h5m46-9h5v9h-5"
        stroke="currentColor"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <circle cx="32" cy="8" r="4" fill="#ffbe63" />
      <rect x="8" y="15" width="48" height="40" rx="15" fill="currentColor" />
      <rect x="13" y="22" width="38" height="26" rx="10" fill="#1e1e33" />
      {purple ? (
        <path
          d="M24 32v5m16-5v5"
          stroke="white"
          strokeLinecap="round"
          strokeWidth="4"
        />
      ) : (
        <path
          d="M26 30l-6 5 6 5m12-10 6 5-6 5m-4-12-4 14"
          stroke="currentColor"
          strokeWidth="3"
          fill="none"
        />
      )}
      <path
        d="M22 18h16"
        stroke="white"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
function retained(t: Card) {
  return t.stage === "Done" && t.error?.includes("Сохранена локальная ветка");
}
function attention(t: Card) {
  if (retained(t)) return "";
  return (
    t.error ||
    (t.requests
      ? "Запрос BB · " + t.requests
      : t.question ||
        (t.state === "error"
          ? "Ошибка агента"
          : t.stage === "Review"
            ? "Проверить результат"
            : t.state === "idle" && t.stage === "In Progress"
              ? "Проверить ответ"
              : ""))
  );
}
const labels: Record<string, string> = {
  active: "Работает",
  idle: "Свободен",
  pending: "Ожидает",
  error: "Ошибка",
  starting: "Запуск",
  unknown: "Нет связи",
  provisioning: "Подготовка",
};
const empty = { title: "", body: "", repos: {}, auto: false };
function Factory() {
  const rpc = useRpc<typeof rpcContract>();
  const [data, set] = useState<Snapshot>(),
    [tab, page] = useState(0),
    [err, error] = useState(""),
    [busy, wait] = useState(false);
  const [panel, show] = useState(""),
    [item, select] = useState<Card>(),
    [form, change] = useState<NonNullable<Action["data"]>>(empty),
    [who, assign] = useState("developer"),
    [person, update] = useState<Agent>(),
    [chat, open] = useState(""),
    [over, hover] = useState("");
  const original = useRef<Agent | undefined>(undefined),
    seq = useRef(0);
  async function refresh() {
    const id = ++seq.current;
    try {
      const result = await rpc.call("snapshot");
      if (id === seq.current) set(result);
    } catch (e) {
      error(String(e));
    }
  }
  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 3500);
    return () => clearInterval(id);
  }, [rpc]);
  async function send(x: Action, after?: (s: string) => void) {
    wait(true);
    error("");
    try {
      const id = await rpc.call("act", x);
      await refresh();
      show("");
      after?.(id);
    } catch (e) {
      error(String(e));
    } finally {
      wait(false);
    }
  }
  const tasks = data?.tasks || [],
    people = data?.people || [],
    inbox = tasks.filter(attention),
    coord = people.find((p) => p.key === "coordinator");
  function edit(t?: Card) {
    select(t);
    change(
      t
        ? { title: t.title, body: t.body, repos: t.repos, auto: t.auto }
        : empty,
    );
    assign(t?.owner || "developer");
    show("edit");
  }
  function profile(a?: Agent) {
    original.current = a;
    update(
      a || {
        name: "",
        key: "new",
        role: "",
        memory: "",
        provider: "",
        model: "",
        reason: "",
      },
    );
    show("profile");
  }
  function view(id: string) {
    open(id);
    show("chat");
  }
  function move(t: Card, stage: Card["stage"], before?: string) {
    if (before === t.id || busy) return;
    if (stage === "In Progress" && !t.thread) {
      edit(t);
      show("start");
      return;
    }
    if (stage === "Done" && t.stage !== "Done") {
      select(t);
      show("close");
      return;
    }
    send({ op: "move", id: t.id, rev: t.rev, stage, before });
  }
  const current = { id: item?.id, rev: item?.rev };
  function row(t: Card) {
    return (
      <button key={t.id} className="sfrow" onClick={() => edit(t)}>
        <code>{t.id}</code>
        <strong>{t.title}</strong>
        <small>{attention(t) || t.stage}</small>
        <Icon name="ChevronRight" />
      </button>
    );
  }
  return (
    <div
      className="sf bg-background text-foreground"
      onKeyDown={(e) => {
        if (e.key === "Escape") show("");
      }}
    >
      <header>
        {tabs.map((name, i) => (
          <button
            key={i}
            className={tab === i ? "selected" : ""}
            onClick={() => page(i)}
          >
            <Icon name={icons[i]} />
            {name}
            {i === 1 && inbox.length > 0 && <b>{inbox.length}</b>}
          </button>
        ))}
        <button className="primary push" onClick={() => edit()}>
          <Icon name="Plus" />
          Новая задача
        </button>
      </header>
      {err && (
        <button className="sferror" onClick={() => error("")}>
          {err} ×
        </button>
      )}
      {busy && <div className="sfbusy">Выполняю…</div>}
      {!data ? (
        <div className="center">Загрузка…</div>
      ) : tab === 0 ? (
        <main>
          <div className="line">
            <h2>Задачи</h2>
            <b>{tasks.length}</b>
            <small className="push">
              <Icon name="FolderOpen" />
              {data.root.split("/").pop()}
            </small>
          </div>
          <div className="lanes">
            {lanes.map((stage, i) => {
              const cards = tasks.filter((t) => t.stage === stage);
              function drop(e: React.DragEvent, before?: string) {
                e.preventDefault();
                e.stopPropagation();
                hover("");
                const t = tasks.find(
                  (t) => t.id === e.dataTransfer.getData("text/plain"),
                );
                if (t) move(t, stage, before);
              }
              return (
                <section
                  key={stage}
                  className={over === stage ? "target" : ""}
                  onDragOver={(e) => {
                    e.preventDefault();
                    hover(stage);
                  }}
                  onDrop={(e) => drop(e)}
                >
                  <div className="line">
                    <i style={{ background: colors[i] }} />
                    {stage}
                    <b>{cards.length}</b>
                    {i === 0 && (
                      <button
                        className="push"
                        aria-label="Добавить"
                        onClick={() => edit()}
                      >
                        <Icon name="Plus" />
                      </button>
                    )}
                  </div>
                  {cards.map((t, n) => (
                    <button
                      key={t.id}
                      className={"sfcard " + (over === t.id ? "target" : "")}
                      draggable
                      onDragStart={(e) =>
                        e.dataTransfer.setData("text/plain", t.id)
                      }
                      onDragEnd={() => hover("")}
                      onDragOver={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        hover(t.id);
                      }}
                      onDrop={(e) => drop(e, t.id)}
                      onClick={() => edit(t)}
                      onKeyDown={(e) => {
                        if (
                          e.altKey &&
                          ["ArrowUp", "ArrowDown"].includes(e.key)
                        ) {
                          e.preventDefault();
                          const up = e.key === "ArrowUp";
                          if (up && n === 0) return;
                          move(t, stage, cards[n + (up ? -1 : 2)]?.id);
                        }
                      }}
                    >
                      <div className="line">
                        <code>{t.id}</code>
                        <span className="push">
                          <Icon
                            name={t.thread ? "MessageSquare" : "GripVertical"}
                          />
                        </span>
                      </div>
                      <strong>{t.title}</strong>
                      {Object.keys(t.repos).length > 0 && (
                        <small>
                          <Icon name="GitBranch" />
                          {Object.keys(t.repos).join(" · ")}
                        </small>
                      )}
                      {retained(t) && (
                        <small>
                          <Icon name="HardDrive" />
                          Ветка сохранена локально
                        </small>
                      )}
                      {attention(t) && (
                        <div className={t.error ? "warning danger" : "warning"}>
                          {attention(t)}
                        </div>
                      )}
                      {t.owner && (
                        <footer>
                          <Bot size={19} />
                          {people.find((p) => p.key === t.owner)?.name}
                          <span className={"push " + t.state}>
                            {labels[t.state] || t.state}
                          </span>
                        </footer>
                      )}
                    </button>
                  ))}
                  {!cards.length && (
                    <div className="vacant">
                      <Icon
                        name={
                          ["Layers", "ListTodo", "Play", "Eye", "CheckCheck"][i]
                        }
                      />
                      {
                        [
                          "Добавьте идею",
                          "Очередь пуста",
                          "Перенесите для запуска",
                          "Нет на проверке",
                          "Здесь будут результаты",
                        ][i]
                      }
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </main>
      ) : tab === 1 ? (
        <article>
          <h2>Входящие</h2>
          {inbox.length ? (
            inbox.map(row)
          ) : (
            <div className="center">
              <Icon name="CheckCheck" />
              Всё разобрано
            </div>
          )}
        </article>
      ) : tab === 2 ? (
        coord?.chat ? (
          <ThreadChat threadId={coord.chat} className="min-h-0 flex-1" />
        ) : (
          <div className="center">
            <Bot purple size={86} />
            <h2>Координатор</h2>
            <p>Обсудите идею и попросите добавить задачу в бэклог.</p>
            <button
              className="primary"
              onClick={() => send({ op: "chat", key: "coordinator" })}
            >
              Открыть чат
            </button>
          </div>
        )
      ) : (
        <article>
          <div className="line">
            <h2>Команда</h2>
            <button className="primary push" onClick={() => profile()}>
              ＋ Добавить агента
            </button>
          </div>
          <div className="team">
            {people.map((a) => (
              <section key={a.key}>
                <div className="line">
                  <Bot purple={a.key === "coordinator"} size={72} />
                  <div>
                    <h3>{a.name}</h3>
                    <small>{a.role.slice(0, 95)}</small>
                  </div>
                </div>
                <footer>
                  <button onClick={() => profile(a)}>
                    <Icon name="SlidersHorizontal" />
                    Профиль
                  </button>
                  <button
                    className="push"
                    onClick={() => send({ op: "chat", key: a.key }, view)}
                  >
                    <Icon name="MessageCircle" />
                    Открыть чат
                  </button>
                </footer>
              </section>
            ))}
          </div>
          <h3>Задачи команды</h3>
          {tasks.filter((t) => t.owner && t.stage !== "Done").map(row)}
        </article>
      )}
      {panel && (
        <div
          className="shade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !busy) show("");
          }}
        >
          <aside className={panel === "chat" ? "wide" : ""}>
            <div className="line">
              <h3>
                {panel === "chat"
                  ? "Рабочий чат"
                  : panel === "profile"
                    ? "Профиль"
                    : item?.id || "Новая задача"}
              </h3>
              <button className="push" onClick={() => show("")}>
                <Icon name="X" />
              </button>
            </div>
            {panel === "chat" ? (
              <ThreadChat
                threadId={chat}
                permissionPolicy="editable"
                className="min-h-0 flex-1"
              />
            ) : panel === "profile" && person ? (
              <>
                {(
                  [
                    ["name", "Имя"],
                    ["role", "Роль · SOUL.md"],
                    ["memory", "Память · MEMORY.md"],
                    ["provider", "Провайдер"],
                    ["model", "Модель"],
                    ["reason", "Уровень рассуждений"],
                  ] as const
                ).map(([k, l]) => {
                  const props = {
                    value: person[k],
                    onChange: (
                      e: React.ChangeEvent<
                        HTMLInputElement | HTMLTextAreaElement
                      >,
                    ) => update({ ...person, [k]: e.target.value }),
                  };
                  return (
                    <label key={k}>
                      {l}
                      {k === "role" || k === "memory" ? (
                        <textarea {...props} />
                      ) : (
                        <input
                          {...props}
                          placeholder={k === "name" ? "" : "По умолчанию в BB"}
                        />
                      )}
                    </label>
                  );
                })}
                <button
                  className="primary"
                  disabled={!person.name.trim()}
                  onClick={() =>
                    send({ op: "profile", person, original: original.current })
                  }
                >
                  Сохранить профиль
                </button>
              </>
            ) : panel === "close" ? (
              <>
                <h2>{item?.title}</h2>
                <p>
                  Принять результат и архивировать документы? Чистые рабочие
                  копии со слитыми или отправленными изменениями будут удалены.
                  Ветки останутся.
                </p>
                <button
                  className="primary"
                  onClick={() =>
                    send({ op: "move", ...current, stage: "Done" })
                  }
                >
                  Закрыть задачу
                </button>
              </>
            ) : (
              <>
                {item && (
                  <>
                    <select
                      value={item.stage}
                      disabled={item.archived}
                      onChange={(e) =>
                        move(item, e.target.value as Card["stage"])
                      }
                    >
                      {lanes.map((l) => (
                        <option key={l}>{l}</option>
                      ))}
                    </select>
                    {retained(item) && (
                      <div className="warning">
                        Коммит остался в локальной ветке. Рабочая копия
                        сохранена до слияния или отправки.
                      </div>
                    )}
                    {attention(item) && (
                      <div className="warning">{attention(item)}</div>
                    )}
                    {item.thread && (
                      <button
                        className="primary"
                        onClick={() => view(item.thread!)}
                      >
                        Открыть рабочий чат
                      </button>
                    )}
                    {item.question && (
                      <button
                        onClick={() => send({ op: "answer", ...current })}
                      >
                        Вопрос решён
                      </button>
                    )}
                    {item.error && item.stage === "Done" && (
                      <button onClick={() => send({ op: "retry", ...current })}>
                        Повторить очистку
                      </button>
                    )}
                  </>
                )}
                <label>
                  Название
                  <input
                    autoFocus={!item}
                    value={form.title}
                    maxLength={180}
                    onChange={(e) => change({ ...form, title: e.target.value })}
                  />
                </label>
                <label>
                  Постановка
                  <textarea
                    rows={6}
                    value={form.body}
                    placeholder="Цель и критерии готовности"
                    onChange={(e) => change({ ...form, body: e.target.value })}
                  />
                </label>
                <div>Репозитории</div>
                {[
                  ...new Set([
                    ...(item?.folder ? [] : data?.repos || []),
                    ...Object.keys(form.repos),
                  ]),
                ].map((n) => (
                  <div className="line" key={n}>
                    <small>{n}</small>
                    <select
                      className="push"
                      disabled={!!item?.folder}
                      value={form.repos[n] || ""}
                      onChange={(e) => {
                        const repos = { ...form.repos };
                        if (e.target.value)
                          repos[n] = e.target.value as "Local";
                        else delete repos[n];
                        change({ ...form, repos });
                      }}
                    >
                      <option value="">Не выбран</option>
                      <option>Local</option>
                      <option>Push</option>
                      <option>Draft PR</option>
                    </select>
                  </div>
                ))}
                {!item?.thread && item?.stage !== "Done" && (
                  <>
                    <label className="line">
                      <input
                        type="checkbox"
                        disabled={!!item?.folder}
                        checked={form.auto}
                        onChange={(e) =>
                          change({ ...form, auto: e.target.checked })
                        }
                      />
                      Без согласования плана
                    </label>
                    {item && (
                      <label>
                        Исполнитель
                        <select
                          value={who}
                          onChange={(e) => assign(e.target.value)}
                        >
                          {people
                            .filter((a) => a.key !== "coordinator")
                            .map((a) => (
                              <option value={a.key} key={a.key}>
                                {a.name}
                              </option>
                            ))}
                        </select>
                      </label>
                    )}
                  </>
                )}
                {item?.folder && Object.keys(item.repos).length > 0 && (
                  <small>
                    <Icon name="GitBranch" />
                    sf/{item.folder.slice(3)}
                  </small>
                )}
                {item && (
                  <small>
                    {item.file.replace((data?.root || "") + "/", "")}
                  </small>
                )}
                <div className="line">
                  <button
                    className={item ? "" : "primary"}
                    disabled={!form.title.trim()}
                    onClick={() =>
                      send({
                        op: item ? "edit" : "add",
                        ...current,
                        data: form,
                      })
                    }
                  >
                    {item ? "Сохранить" : "Создать задачу"}
                  </button>
                  {item && !item.thread && item.stage !== "Done" && (
                    <button
                      className="primary push"
                      disabled={!form.title.trim()}
                      onClick={() =>
                        send({ op: "start", ...current, key: who, data: form })
                      }
                    >
                      <Icon name="Play" />
                      Запустить
                    </button>
                  )}
                </div>
              </>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "factory",
    title: "Software Factory",
    icon: "Columns3",
    path: "board",
    component: Factory,
  });
});
