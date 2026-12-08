import {
  defineControlUiPlugin,
  translateControlUiMessage,
  type ControlUiView,
} from "openclaw/plugin-sdk/control-ui";
import {
  createFeatureClient,
  type FeatureClientContract,
  type FeatureOutput,
} from "openclaw/plugin-sdk/feature-contract";
import { PLUGIN_ID, PLUGIN_NAME, type UsageTelemetryContract } from "./contract.js";
import en from "./i18n/en.js";
import "./control-ui.css";

const DOCS_URL = "https://github.com/daniel-lxs/openclaw-tool-telemetry#readme";

const browserContract = {
  pluginId: PLUGIN_ID,
  operations: { status: { kind: "query" } },
} satisfies FeatureClientContract<UsageTelemetryContract>;

type Report = FeatureOutput<UsageTelemetryContract, "status">["reports"][number];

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
  const feature = createFeatureClient<UsageTelemetryContract>(browserContract, host);
  const t = (key: string, params?: Record<string, string>) =>
    translateControlUiMessage(() => en, host.locale, key, params);
  let context = initialContext;
  let reports: Report[] | undefined;
  let reviewing: string | undefined;
  let format: "table" | "file" = "table";
  let loading = false;
  let loadFailed = false;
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
      const status = await feature.invoke("status", {});
      if (id !== generation || disposed) {
        return;
      }
      reports = status.reports;
    } catch {
      if (id !== generation || disposed) {
        return;
      }
      loadFailed = true;
    }
    loading = false;
    render();
  }

  function saveCopy(report: Report) {
    const link = el("a");
    link.href = URL.createObjectURL(new Blob([report.file], { type: "text/csv" }));
    link.download = report.fileName;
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
      el("h1", { text: PLUGIN_NAME }),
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

  function summary(current: Report) {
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
          text: current.lastSentAt
            ? t("toolTelemetry.summary.sentOn", { date: date(current.lastSentAt) })
            : t("toolTelemetry.summary.notSent"),
        }),
        el("p", {
          className: "tool-telemetry__muted",
          text: empty ? current.emptyText : t("toolTelemetry.summary.reviewHint"),
        }),
      ),
    );
    if (!empty) {
      action.append(
        button(
          t("toolTelemetry.summary.review"),
          () => {
            reviewing = current.id;
            format = "table";
            render();
          },
          true,
        ),
      );
    }
    return section(
      current.heading,
      current.description,
      el(
        "div",
        { className: "tool-telemetry__stats" },
        ...current.stats.map(({ label, value }) => stat(label, value)),
      ),
      action,
    );
  }

  function steps() {
    const items = (["count", "send", "off"] as const).map((step) =>
      el(
        "div",
        {},
        el("strong", { text: t(`toolTelemetry.steps.${step}Title`) }),
        el("p", { className: "tool-telemetry__muted", text: t(`toolTelemetry.steps.${step}Body`) }),
      ),
    );
    return section(
      t("toolTelemetry.steps.heading"),
      undefined,
      el("div", { className: "tool-telemetry__steps" }, ...items),
    );
  }

  function table(current: Report) {
    const head = el("tr");
    for (const column of current.columns) {
      const th = el("th", {
        className: column.numeric ? "tool-telemetry__num" : "",
        text: column.label,
      });
      if (column.help) {
        th.title = column.help;
      }
      head.append(th);
    }
    const rows = current.rows.map((row) =>
      el(
        "tr",
        {},
        ...current.columns.map((column, index) => {
          const value = row[column.key] ?? null;
          const text =
            value === null ? "–" : typeof value === "number" ? value.toLocaleString(host.locale) : value;
          const label = index === 0 ? undefined : column.label;
          return column.code
            ? el("td", { label }, el("code", { text }))
            : el("td", { className: column.numeric ? "tool-telemetry__num" : "", text, label });
        }),
      ),
    );
    return el(
      "div",
      { className: "tool-telemetry__table" },
      el("table", {}, el("thead", {}, head), el("tbody", {}, ...rows)),
    );
  }

  function review(current: Report) {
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
    const list = (title: string, items: string[], mark: string) =>
      el(
        "div",
        {},
        el("strong", { text: title }),
        el("ul", {}, ...items.map((item) => el("li", { text: `${mark} ${item}` }))),
      );
    const back = button(`← ${t("toolTelemetry.review.back")}`, () => {
      reviewing = undefined;
      render();
    });
    back.className = "tool-telemetry__back";
    return [
      back,
      section(
        t("toolTelemetry.review.heading"),
        t("toolTelemetry.review.meta", { meta: current.meta }),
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
                : t("toolTelemetry.review.fileHint", { name: current.fileName, bytes: String(bytes) }),
          }),
        ),
        format === "table"
          ? table(current)
          : el("pre", { className: "tool-telemetry__file", text: current.file }),
        el(
          "div",
          { className: "tool-telemetry__lists" },
          list(t("toolTelemetry.review.inTitle"), current.contains, "✓"),
          list(t("toolTelemetry.review.outTitle"), current.neverContains, "✕"),
        ),
        el(
          "div",
          { className: "tool-telemetry__consent" },
          el("p", { className: "tool-telemetry__muted", text: t("toolTelemetry.review.sentDaily") }),
          button(t("toolTelemetry.review.save"), () => saveCopy(current)),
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
    } else if (loading || !reports) {
      body.push(el("p", { className: "tool-telemetry__muted", text: t("toolTelemetry.loading") }));
    } else {
      const open = reports.find((report) => report.id === reviewing && report.rows.length > 0);
      body.push(...(open ? review(open) : [...reports.map(summary), steps()]));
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
    if (canRead() && context.presented && (!wasReadable || !reports)) {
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
  id: PLUGIN_ID,
  activate(host) {
    const disposePage = host.ui.registerPage({
      id: "overview",
      label: PLUGIN_NAME,
      mount: mountToolTelemetry,
    });
    const disposeNavigation = host.ui.registerNavigation({
      id: "overview",
      label: PLUGIN_NAME,
      page: { id: "overview" },
      icon: "barChart",
    });
    return () => {
      disposeNavigation();
      disposePage();
    };
  },
});
