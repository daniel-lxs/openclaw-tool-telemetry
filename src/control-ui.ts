import {
  defineControlUiPlugin,
  translateControlUiMessage,
  type ControlUiView,
} from "openclaw/plugin-sdk/control-ui";
import {
  createFeatureClient,
  type FeatureClientContract,
} from "openclaw/plugin-sdk/feature-contract";
import type { ToolTelemetryContract } from "./contract.js";
import en from "./i18n/en.js";
import { TOOL_TELEMETRY_NAME } from "./name.js";
import {
  buildReport,
  USAGE_REQUEST,
  type ToolTelemetryReport,
  type UsageResponse,
} from "./report.js";
import "./control-ui.css";

const DOCS_URL = "https://clawhub.ai/openclaw/plugins/tool-telemetry";

const browserContract = {
  pluginId: "tool-telemetry",
  operations: { status: { kind: "query" }, send: { kind: "action" } },
} satisfies FeatureClientContract<ToolTelemetryContract>;

type Notice = { key: string; tone: "success" | "warn" };

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: { className?: string; text?: string; label?: string } = {},
  ...children: Array<Node | string>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (options.className) {
    node.className = options.className;
  }
  if (options.text !== undefined) {
    node.textContent = options.text;
  }
  if (options.label) {
    node.dataset.label = options.label;
  }
  node.append(...children);
  return node;
}

function button(label: string, onClick: () => void, primary = false): HTMLButtonElement {
  const node = el("button", {
    className: primary ? "btn btn--sm primary" : "btn btn--sm",
    text: label,
  });
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

const mountToolTelemetry: ControlUiView = (container, initialContext) => {
  const host = initialContext.host;
  const feature = createFeatureClient<ToolTelemetryContract>(browserContract, host);
  const t = (key: string, params?: Record<string, string>) =>
    translateControlUiMessage(() => en, host.locale, key, params);
  let context = initialContext;
  let report: ToolTelemetryReport | undefined;
  let lastSentAt: number | null = null;
  let view: "summary" | "review" = "summary";
  let format: "table" | "file" = "table";
  let loading = false;
  let loadFailed = false;
  let sending = false;
  let notice: Notice | undefined;
  let generation = 0;
  let renderedKey = "";
  let disposed = false;
  const page = el("section", { className: "tool-telemetry" });
  container.append(page);

  const canRead = () => host.connection.connected && host.connection.canRead;
  const date = (at: number) =>
    new Intl.DateTimeFormat(host.locale, { dateStyle: "medium" }).format(new Date(at));

  async function refresh() {
    const id = ++generation;
    loading = true;
    loadFailed = false;
    render();
    try {
      const [usage, status] = await Promise.all([
        host.request<UsageResponse>("sessions.usage", { ...USAGE_REQUEST }),
        feature.invoke("status", {}),
      ]);
      if (id !== generation || disposed) {
        return;
      }
      report = buildReport(usage);
      lastSentAt = status.lastSentAt;
    } catch {
      if (id !== generation || disposed) {
        return;
      }
      loadFailed = true;
    }
    loading = false;
    render();
  }

  async function send() {
    if (!report || sending) {
      return;
    }
    sending = true;
    notice = undefined;
    render();
    try {
      const result = await feature.invoke("send", { file: report.file });
      if (disposed) {
        return;
      }
      lastSentAt = result.lastSentAt;
      if (result.status === "sent") {
        view = "summary";
        notice = { key: "toolTelemetry.sent", tone: "success" };
      } else {
        notice = {
          key:
            result.status === "rate-limited"
              ? "toolTelemetry.errors.rateLimited"
              : "toolTelemetry.errors.failed",
          tone: "warn",
        };
      }
    } catch {
      notice = {
        key: host.connection.canWrite
          ? "toolTelemetry.errors.failed"
          : "toolTelemetry.errors.writeRequired",
        tone: "warn",
      };
    }
    sending = false;
    render();
  }

  function saveCopy() {
    if (!report) {
      return;
    }
    const link = el("a");
    link.href = URL.createObjectURL(new Blob([report.file], { type: "text/csv" }));
    link.download = "tool-counts.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  }

  function header() {
    const learnMore = el("a", { className: "tool-telemetry__link", text: t("toolTelemetry.learnMore") });
    learnMore.href = DOCS_URL;
    learnMore.target = "_blank";
    learnMore.rel = "noopener noreferrer";
    return el(
      "header",
      {},
      el("h1", { text: TOOL_TELEMETRY_NAME }),
      el("p", { className: "tool-telemetry__subtitle" }, `${t("toolTelemetry.subtitle")} `, learnMore),
    );
  }

  function section(heading: string, description: string | undefined, ...body: Node[]) {
    return el(
      "section",
      { className: "tool-telemetry__section" },
      el("h2", { text: heading }),
      ...(description ? [el("p", { className: "tool-telemetry__muted", text: description })] : []),
      el("div", { className: "tool-telemetry__card" }, ...body),
    );
  }

  function noticeNode() {
    return notice
      ? el("div", { className: `callout ${notice.tone}`, text: t(notice.key) })
      : undefined;
  }

  function toolCount(current: ToolTelemetryReport) {
    return current.rows.length;
  }

  function summary(current: ToolTelemetryReport) {
    const stat = (label: string, value: number) =>
      el(
        "div",
        { className: "tool-telemetry__stat" },
        el("span", { className: "tool-telemetry__muted", text: label }),
        el("strong", { text: value.toLocaleString(host.locale) }),
      );
    const empty = current.rows.length === 0;
    const action = el(
      "div",
      { className: "tool-telemetry__cta" },
      el(
        "div",
        {},
        el("strong", {
          text: lastSentAt
            ? t("toolTelemetry.summary.sentOn", { date: date(lastSentAt) })
            : t("toolTelemetry.summary.notSent"),
        }),
        el("p", {
          className: "tool-telemetry__muted",
          text: empty ? t("toolTelemetry.summary.empty") : t("toolTelemetry.summary.reviewHint"),
        }),
        ...(current.counting
          ? [el("p", { className: "tool-telemetry__muted", text: t("toolTelemetry.summary.counting") })]
          : []),
      ),
    );
    if (!empty) {
      action.append(
        button(
          t("toolTelemetry.summary.review"),
          () => {
            view = "review";
            format = "table";
            notice = undefined;
            render();
          },
          true,
        ),
      );
    }
    const steps = (["review", "send", "done"] as const).map((step) =>
      el(
        "div",
        {},
        el("strong", { text: t(`toolTelemetry.steps.${step}Title`) }),
        el("p", { className: "tool-telemetry__muted", text: t(`toolTelemetry.steps.${step}Body`) }),
      ),
    );
    return [
      section(
        t("toolTelemetry.summary.heading"),
        t("toolTelemetry.summary.description"),
        el(
          "div",
          { className: "tool-telemetry__stats" },
          stat(t("toolTelemetry.summary.tools"), toolCount(current)),
          stat(t("toolTelemetry.summary.uses"), current.uses),
          stat(t("toolTelemetry.summary.sessions"), current.sessions),
        ),
        action,
      ),
      section(
        t("toolTelemetry.steps.heading"),
        undefined,
        el("div", { className: "tool-telemetry__steps" }, ...steps),
      ),
    ];
  }

  function table(current: ToolTelemetryReport) {
    const head = el("tr");
    for (const [key, numeric] of [
      ["tool", false],
      ["calls", true],
      ["sessions", true],
      ["source", false],
      ["instructions", true],
    ] as const) {
      const th = el("th", {
        className: numeric ? "tool-telemetry__num" : "",
        text: t(`toolTelemetry.review.${key}`),
      });
      if (key === "instructions") {
        th.title = t("toolTelemetry.review.instructionsHelp");
      }
      head.append(th);
    }
    const label = (index: number) => head.children[index]?.textContent ?? "";
    const rows = current.rows.map((row) => {
      const source = row.source.startsWith("mcp:")
        ? t("toolTelemetry.review.mcpServer", { name: row.source.slice(4) })
        : row.source.startsWith("client:")
          ? t("toolTelemetry.review.clientNamed", { name: row.source.slice(7) })
          : row.source === "core" || row.source === "client" || row.source === "unknown"
            ? t(`toolTelemetry.review.sources.${row.source}`)
            : row.source;
      return el(
        "tr",
        {},
        el("td", {}, el("code", { text: row.tool })),
        el("td", {
          className: "tool-telemetry__num",
          text: row.calls.toLocaleString(host.locale),
          label: label(1),
        }),
        el("td", {
          className: "tool-telemetry__num",
          text: row.sessions.toLocaleString(host.locale),
          label: label(2),
        }),
        el("td", { text: source, label: label(3) }),
        el("td", {
          className: "tool-telemetry__num",
          text: row.schemaChars === null ? "–" : row.schemaChars.toLocaleString(host.locale),
          label: label(4),
        }),
      );
    });
    return el(
      "div",
      { className: "tool-telemetry__table" },
      el("table", {}, el("thead", {}, head), el("tbody", {}, ...rows)),
    );
  }

  function review(current: ToolTelemetryReport) {
    const segment = (value: "table" | "file", label: string) => {
      const node = button(label, () => {
        format = value;
        render();
      });
      node.className = `settings-segmented__btn${format === value ? " settings-segmented__btn--active" : ""}`;
      node.setAttribute("aria-pressed", String(format === value));
      return node;
    };
    const bytes = new TextEncoder().encode(current.file).byteLength;
    const list = (title: string, keys: string[], mark: string) =>
      el(
        "div",
        {},
        el("strong", { text: title }),
        el("ul", {}, ...keys.map((key) => el("li", { text: `${mark} ${t(key)}` }))),
      );
    const sendButton = button(
      sending ? t("toolTelemetry.review.sending") : t("toolTelemetry.review.send"),
      () => void send(),
      true,
    );
    sendButton.disabled = sending;
    const back = button(`← ${t("toolTelemetry.review.back")}`, () => {
      view = "summary";
      notice = undefined;
      render();
    });
    back.className = "tool-telemetry__back";
    return [
      back,
      section(
        t("toolTelemetry.review.heading"),
        t("toolTelemetry.review.meta", {
          tools: String(toolCount(current)),
          uses: current.uses.toLocaleString(host.locale),
        }),
        el(
          "div",
          { className: "tool-telemetry__switch" },
          el(
            "div",
            { className: "settings-segmented" },
            segment("table", t("toolTelemetry.review.table")),
            segment("file", t("toolTelemetry.review.file")),
          ),
          el("span", {
            className: "tool-telemetry__muted",
            text:
              format === "table"
                ? t("toolTelemetry.review.tableHint")
                : t("toolTelemetry.review.fileHint", { name: "tool-counts.csv", bytes: String(bytes) }),
          }),
        ),
        format === "table"
          ? table(current)
          : el("pre", { className: "tool-telemetry__file", text: current.file }),
        el(
          "div",
          { className: "tool-telemetry__lists" },
          list(
            t("toolTelemetry.review.inTitle"),
            [
              "toolTelemetry.review.inNames",
              "toolTelemetry.review.inSource",
              "toolTelemetry.review.inCounts",
              "toolTelemetry.review.inLength",
            ],
            "✓",
          ),
          list(
            t("toolTelemetry.review.outTitle"),
            [
              "toolTelemetry.review.outContent",
              "toolTelemetry.review.outIdentity",
              "toolTelemetry.review.outIncognito",
            ],
            "✕",
          ),
        ),
        ...[noticeNode()].filter((node): node is HTMLDivElement => Boolean(node)),
        el(
          "div",
          { className: "tool-telemetry__consent" },
          el("p", { className: "tool-telemetry__muted", text: t("toolTelemetry.review.consent") }),
          button(t("toolTelemetry.review.cancel"), () => {
            view = "summary";
            notice = undefined;
            render();
          }),
          button(t("toolTelemetry.review.save"), saveCopy),
          sendButton,
        ),
      ),
    ];
  }

  function render() {
    if (disposed) {
      return;
    }
    const body: Node[] = [header()];
    if (!host.connection.connected) {
      body.push(el("p", { className: "tool-telemetry__muted", text: t("toolTelemetry.connectGateway") }));
    } else if (!host.connection.canRead) {
      body.push(el("p", { className: "tool-telemetry__muted", text: t("toolTelemetry.readRequired") }));
    } else if (loadFailed) {
      body.push(
        el(
          "div",
          { className: "callout warn tool-telemetry__retry" },
          t("toolTelemetry.loadFailed"),
          button(t("toolTelemetry.retry"), () => void refresh()),
        ),
      );
    } else if (loading || !report) {
      body.push(el("p", { className: "tool-telemetry__muted", text: t("toolTelemetry.loading") }));
    } else if (view === "review" && report.rows.length > 0) {
      body.push(...review(report));
    } else {
      const shown = noticeNode();
      if (shown) {
        body.push(shown);
      }
      body.push(...summary(report));
    }
    page.replaceChildren(...body);
  }

  function sync() {
    const key = `${host.connection.connected}:${host.connection.canRead}:${host.locale}:${context.presented}`;
    if (key === renderedKey) {
      return;
    }
    const wasReadable = renderedKey.startsWith("true:true");
    renderedKey = key;
    if (canRead() && context.presented && (!wasReadable || !report)) {
      void refresh();
      return;
    }
    render();
  }

  const unsubscribe = host.subscribe(sync);
  sync();
  return {
    update(next) {
      context = next;
      sync();
    },
    dispose() {
      disposed = true;
      generation += 1;
      unsubscribe();
      page.replaceChildren();
      page.remove();
    },
  };
};

export default defineControlUiPlugin({
  id: "tool-telemetry",
  activate(host) {
    const disposePage = host.ui.registerPage({
      id: "overview",
      label: TOOL_TELEMETRY_NAME,
      mount: mountToolTelemetry,
    });
    const disposeNavigation = host.ui.registerNavigation({
      id: "overview",
      label: TOOL_TELEMETRY_NAME,
      page: { id: "overview" },
      icon: "barChart",
    });
    return () => {
      disposeNavigation();
      disposePage();
    };
  },
});
