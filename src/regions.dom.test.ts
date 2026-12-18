// @vitest-environment happy-dom
// The window's regions for F6, and Tab inside a control region (regions.ts).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { f6Moves, nextInRegion, nextRegion, noteFocus, PANE_REGIONS, regionKind, regions, regionTarget } from "./regions";

let host: HTMLDivElement;
const $ = (sel: string) => host.querySelector<HTMLElement>(sel)!;

beforeEach(() => {
  host = document.createElement("div");
  // The window's layout, as App draws it: screen order is page order.
  host.innerHTML = `
    <div data-region="tabs"><span role="tab" tabindex="-1" id="t1">a</span><span role="tab" tabindex="0" id="t2">b</span>
      <button class="close" tabindex="-1">x</button><button id="newtab">+</button></div>
    <div data-region="toolbar"><button id="back" disabled>back</button><button id="up">up</button><input id="find"><button id="hid">h</button></div>
    <aside data-region="sidebar" tabindex="-1" id="side"></aside>
    <section data-region="files" tabindex="0" id="files"></section>
    <aside data-region="inspector" tabindex="-1" id="insp"></aside>
    <div class="term-drawer" id="drawer" role="region" aria-label="Terminal">
      <div class="term-head" data-region="tabs" id="thead"><div role="tablist"><span role="tab" tabindex="-1" id="ttab1">sh</span><span role="tab" tabindex="0" id="ttab">bash</span>
        <button class="close" tabindex="-1">x</button></div><button id="tplus">+</button><button id="tclose">x</button></div>
      <div data-region="terminal" class="term-stack" id="term"><div class="term-body hidden"></div><div class="term-body" id="tb" tabindex="0"><div class="xterm"><textarea id="xta"></textarea></div></div></div>
    </div>
    <div data-region="status" tabindex="-1" id="status"><button id="termbtn">term</button></div>
    <div data-region="toasts" id="toasts"></div>`;
  document.body.appendChild(host);
});
afterEach(() => host.remove());

describe("F6", () => {
  it("visits the regions in screen order, skipping a closed terminal and no toasts", () => {
    expect(regions().map(regionKind)).toEqual(["tabs", "toolbar", "sidebar", "files", "inspector", "status"]);
    $("#drawer").classList.add("open");
    const toast = document.createElement("div");
    $("#toasts").appendChild(toast);
    // The terminal's tab strip is a stop of its own, before its screen.
    expect(regions().map(r => r.id || regionKind(r))).toEqual(
      ["tabs", "toolbar", "side", "files", "insp", "thead", "term", "status", "toasts"]);
  });

  it("goes on from the region the focus is in, round at either end", () => {
    expect(regionKind(nextRegion($("#files"), false))).toBe("inspector");
    expect(regionKind(nextRegion($("#files"), true))).toBe("sidebar");
    expect(regionKind(nextRegion($("#termbtn"), false))).toBe("tabs");
    expect(regionKind(nextRegion($("#t2"), true))).toBe("status");
    // From nowhere: the first, or with Shift the last.
    expect(regionKind(nextRegion(null, false))).toBe("tabs");
  });

  it("lands on the region's own place: the shown tab, the list, the open terminal, the first control", () => {
    expect(regionTarget($("[data-region=tabs]")).id).toBe("t2");
    expect(regionTarget($("#files")).id).toBe("files");
    expect(regionTarget($("#side")).id).toBe("side");
    expect(regionTarget($("#term")).id).toBe("tb");
    expect(regionTarget($("#thead")).id).toBe("ttab");
    expect(regionTarget($("[data-region=toolbar]")).id).toBe("up");
    // A region with nothing to Tab to takes the focus itself.
    expect(regionTarget($("#insp")).id).toBe("insp");
  });

  it("leaves plain F6 to the program in the terminal; Shift+F6 leaves it", () => {
    $("#drawer").classList.add("open");
    expect(f6Moves($("#xta"), false)).toBe(false);
    expect(f6Moves($("#xta"), true)).toBe(true);
    // Shift+F6 from the screen: its tab strip.
    expect(nextRegion($("#xta"), true)!.id).toBe("thead");
    // Outside the terminal's screen F6 moves as everywhere, and visits the
    // strip, then the screen.
    expect(f6Moves($("#ttab"), false)).toBe(true);
    expect(f6Moves($("#files"), false)).toBe(true);
    expect(f6Moves(null, false)).toBe(true);
    expect(nextRegion($("#insp"), false)!.id).toBe("thead");
    expect(nextRegion($("#ttab"), false)!.id).toBe("term");
    expect(nextRegion($("#ttab"), true)!.id).toBe("insp");
  });

  it("gives a region back the control it had", () => {
    noteFocus($("#hid"));
    expect(regionTarget($("[data-region=toolbar]")).id).toBe("hid");
  });
});

describe("Tab inside a region", () => {
  it("moves between the region's enabled controls in the Tab order, round", () => {
    const bar = $("[data-region=toolbar]");
    expect(nextInRegion(bar, $("#up"), false)!.id).toBe("find");
    expect(nextInRegion(bar, $("#hid"), false)!.id).toBe("up");
    expect(nextInRegion(bar, $("#up"), true)!.id).toBe("hid");
    const tabs = $("[data-region=tabs]");
    // The tablist is one stop (its shown tab); close buttons aren't stops.
    expect(nextInRegion(tabs, $("#t2"), false)!.id).toBe("newtab");
    expect(nextInRegion(tabs, $("#newtab"), false)!.id).toBe("t2");
    // The terminal's strip the same way: its shown tab, +, close.
    const strip = $("#thead");
    expect(nextInRegion(strip, $("#ttab"), false)!.id).toBe("tplus");
    expect(nextInRegion(strip, $("#tplus"), false)!.id).toBe("tclose");
    expect(nextInRegion(strip, $("#tclose"), false)!.id).toBe("ttab");
  });

  it("is left to App for the sidebar, the file lists and the terminal", () => {
    expect([...PANE_REGIONS].sort()).toEqual(["files", "sidebar", "terminal"]);
  });
});
