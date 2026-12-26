import assert from "node:assert/strict";
import { bundleInMemory } from "../build.mjs";
import { chromium } from "playwright";

const [bundle] = await bundleInMemory({
  code: `export { default as Plotly } from './src/plotly';
      export { PlotlyGraph } from './src/plotly-graph-card';`,
  name: "ResizeTest",
});
const browser = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.install(); // time runs normally until fastForward
  await page.setContent("<!doctype html><body></body>");
  await page.addScriptTag({
    content: bundle.code,
  });
  const results = await page.evaluate(async () => {
    const { Plotly, PlotlyGraph } = ResizeTest;
    const check = (condition, message) => {
      if (!condition) throw new Error(message);
    };
    const wait = async (condition) => {
      const deadline = performance.now() + 5000;
      while (!condition()) {
        if (performance.now() > deadline) throw new Error("Resize timed out");
        await new Promise(requestAnimationFrame);
      }
    };
    const settle = () => new Promise((resolve) => setTimeout(resolve, 100));
    let notifications = 0;
    const NativeObserver = window.ResizeObserver;
    window.ResizeObserver = class extends NativeObserver {
      constructor(callback) {
        super((...args) => {
          notifications++;
          callback(...args);
        });
      }
    };
    customElements.define(
      "ha-card",
      class extends HTMLElement {
        connectedCallback() {
          this.style.display = "block";
        }
      },
    );
    const card = new PlotlyGraph();
    card.style.cssText = "display:block;width:480px";
    card.hass = {
      states: {},
      locale: { language: "en", first_weekday: "monday" },
    };
    const counts = { parse: 0, react: 0 };
    const update = card.configParser.update.bind(card.configParser);
    card.configParser.update = (...args) => {
      counts.parse++;
      return update(...args);
    };
    const react = Plotly.react;
    Plotly.react = (...args) => {
      counts.react++;
      return react(...args);
    };
    await card.setConfig({
      type: "custom:plotly-graph",
      refresh_interval: 0,
      entities: [{ entity: "", x: [1, 2], y: [1, 2] }],
    });
    document.body.append(card);
    await wait(() => card.contentEl._fullLayout?.width === 480);
    await settle();
    const results = [];
    try {
      let before = { ...counts };
      let observed = notifications;
      card.handles.resizeObserver.unobserve(card.cardEl);
      card.handles.resizeObserver.observe(card.cardEl);
      await wait(() => notifications > observed);
      await settle();
      check(
        counts.parse === before.parse && counts.react === before.react,
        "Unchanged size triggered parsing or rendering",
      );
      results.push("unchanged-size callbacks do not render");

      observed = notifications;
      card.style.display = "none";
      await wait(() => notifications > observed);
      await settle();
      check(
        counts.parse === before.parse && counts.react === before.react,
        "Hidden card triggered parsing or rendering",
      );
      card.style.width = "540px";
      card.style.display = "block";
      await wait(() => card.contentEl._fullLayout.width === 540);
      await settle();
      results.push("hidden card is skipped and resizes when shown");

      before = { ...counts };
      card.style.width = "620px";
      await wait(() => card.contentEl._fullLayout.width === 620);
      await settle();
      check(
        counts.parse > before.parse && counts.react > before.react,
        "Width change skipped the normal parse/render path",
      );
      check(!card.errorMsgEl.textContent.trim(), card.errorMsgEl.textContent);
      results.push("normal width changes parse and render");

      await card.setConfig({
        type: "custom:plotly-graph",
        refresh_interval: 0,
        entities: ["Battery", "Home", "Price"].map((name) => ({
          entity: "",
          name,
          x: [1, 2],
          y: [1, 2],
        })),
        layout: { height: 340, uirevision: "keep" },
      });
      card.style.width = "150px";
      await wait(() => card.contentEl._fullLayout.width === 150);
      await settle();
      const topMargin = () => card.contentEl._fullLayout._size.t;
      const wrappedMargin = topMargin();
      before = { ...counts };
      card.style.width = "629px";
      await wait(() => card.contentEl._fullLayout.width === 629);
      await settle();
      const legend = card.contentEl.querySelector(".legend");
      const plotTop = card.contentEl.getBoundingClientRect().top + topMargin();
      check(topMargin() < wrappedMargin, "Legend did not unwrap on resize");
      check(
        Math.abs(legend.getBoundingClientRect().bottom - plotTop) < 1,
        "Unwrapped legend overlaps the plot",
      );
      check(
        counts.react === before.react + 1,
        "Legend repair triggered another full render",
      );
      results.push(
        "unwrapped legends stay above the plot without another react",
      );
      await card.setConfig({ ...card.config, layout: {} });

      const panel = document.createElement("div");
      panel.style.cssText = "width:700px;height:700px";
      document.body.append(panel);
      card.style.width = "";
      card.layout = "panel";
      panel.append(card);
      const fitsPanel = () =>
        Math.abs(
          card.contentEl._fullLayout.height +
            card.titleEl.offsetHeight -
            (panel.clientHeight - 5),
        ) < 1;
      await wait(fitsPanel);
      check(card.offsetHeight === 700, "Panel host does not fill its parent");
      results.push("panel cards fill the available height");

      await card.setConfig({
        ...card.config,
        title: "Panel title",
      });
      await wait(
        () => card.titleEl.textContent === "Panel title" && fitsPanel(),
      );
      results.push("panel height accounts for title changes");

      panel.style.cssText = "width:600px;height:600px";
      await wait(() => card.contentEl._fullLayout.width === 600 && fitsPanel());
      results.push("panel cards follow parent width and height changes");

      await card.setConfig({ ...card.config, layout: { height: 420 } });
      await wait(() => card.contentEl._fullLayout.height === 420);
      results.push("explicit plot height takes precedence in panel views");
      card.layout = undefined;
      await card.setConfig({ ...card.config, layout: {} });
      await wait(() => card.contentEl._fullLayout.height === 285);
      check(
        card.offsetHeight < 600,
        "Non-panel card retains full panel height",
      );
      results.push("leaving panel mode restores the normal card height");

      // Sections give hui-card an inline wrapper inside a fixed-height grid cell.
      const wrapper = document.createElement("hui-card");
      panel.append(wrapper);
      wrapper.append(card);
      card.layout = "grid";
      await card.setConfig({
        ...card.config,
        grid_options: { columns: "full", rows: 8 },
      });
      panel.style.height = `${8 * 56 + 7 * 8}px`;
      await wait(fitsPanel);
      check(card.offsetHeight === 504, "Grid card ignores the allocated rows");
      results.push("grid cards fill the height allocated by grid_options.rows");

      panel.style.height = "";
      await card.setConfig({
        ...card.config,
        grid_options: { columns: "full", rows: "auto" },
      });
      await wait(() => card.contentEl._fullLayout.height === 285);
      check(
        card.offsetHeight === 285 + card.titleEl.offsetHeight,
        "Auto-height grid card stretches or collapses",
      );
      results.push("grid cards with automatic rows keep their normal height");
      panel.remove();
      return results;
    } finally {
      card.remove();
      Plotly.purge(card.contentEl);
      Plotly.react = react;
      window.ResizeObserver = NativeObserver;
    }
  });

  // Off-screen cards update every 30 s, and catch up once visible
  const offScreen = (step) =>
    page.evaluate(async (step) => {
      const { Plotly, PlotlyGraph } = ResizeTest;
      const frames = async (n) => {
        for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
      };
      // Slow machines need more frames: wait for the change, up to ~2 s
      const until = async (condition) => {
        for (let i = 0; i < 120 && !condition(); i++) await frames(1);
      };
      const ysChange = async () => {
        const before = ys();
        await until(() => ys() !== before);
        return ys();
      };
      const ys = () => window.card.contentEl.data[0].y.join();
      const config = (y) => ({
        type: "custom:plotly-graph",
        refresh_interval: 0,
        entities: [{ entity: "", x: [1, 2], y }],
      });
      if (step === "mount") {
        // Keep the card's visibility callback, to replay batched entries
        const NativeObserver = (window.NativeIntersectionObserver =
          window.IntersectionObserver);
        window.IntersectionObserver = class extends NativeObserver {
          constructor(callback, options) {
            super(callback, options);
            window.onVisibility = callback;
          }
        };
        const card = (window.card = new PlotlyGraph());
        card.style.cssText = "display:block;width:480px";
        card.hass = { states: {}, locale: { language: "en" } };
        await card.setConfig(config([1, 2]));
        document.body.append(card);
        while (!card.contentEl.data) await frames(1);
        window.spacer = document.createElement("div");
        window.spacer.style.height = "3000px";
        card.before(window.spacer); // below the fold
        await until(() => !card.onScreen);
        return card.onScreen;
      }
      if (step === "update") {
        await window.card.setConfig(config([window.nextY++]));
        await frames(10);
        return ys();
      }
      if (step === "rendered") return ysChange();
      if (step === "batched") {
        // The browser was busy: the stale "off-screen" entry comes first
        const result = ysChange();
        window.onVisibility([
          { isIntersecting: false },
          { isIntersecting: true },
        ]);
        const ysAfter = await result;
        window.onVisibility([{ isIntersecting: false }]); // still below the fold
        return ysAfter;
      }
      if (step === "scroll") {
        window.IntersectionObserver = window.NativeIntersectionObserver;
        window.spacer.remove();
        const result = await ysChange();
        window.card.remove();
        Plotly.purge(window.card.contentEl);
        return result;
      }
    }, step);
  await page.evaluate(() => (window.nextY = 3));
  assert.equal(await offScreen("mount"), false);
  // Rendered right before going off-screen: the update waits
  assert.equal(await offScreen("update"), "1,2");
  await page.clock.fastForward(30_000);
  assert.equal(await offScreen("rendered"), "3");
  results.push("off-screen cards update every 30 s");
  assert.equal(await offScreen("update"), "3");
  assert.equal(await offScreen("batched"), "4");
  results.push("off-screen cards use the latest of batched visibility changes");
  assert.equal(await offScreen("update"), "4");
  assert.equal(await offScreen("scroll"), "5");
  results.push("off-screen cards catch up once visible");

  console.log(
    `${results.length} resize browser checks passed:\n${results.join("\n")}`,
  );
  assert.deepEqual(errors, []);
  console.log(
    `${results.length} resize browser checks passed:\n${results.join("\n")}`,
  );
} finally {
  await browser.close();
}
