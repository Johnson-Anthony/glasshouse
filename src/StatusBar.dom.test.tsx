// @vitest-environment happy-dom
// The status bar's path is somebody else's text: drawn isolated, with its
// direction controls shown as marks (FileName.tsx), as every name is.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { StatusBar } from "./StatusBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("the status bar's path", () => {
  it("is drawn with FileName: isolated, its controls marked", () => {
    act(() => root.render(
      <StatusBar items={["path"]} selectedCount={0} totalCount={0} folderSize="" selectionSize={null}
                 path={"/home/u/invoice\u{202E}txt.exe"} gitInfo={null} onToggleTerm={() => {}} />,
    ));
    const bdi = host.querySelector(".sb-seg .val bdi")!;
    expect(bdi).not.toBeNull();
    expect(bdi.textContent).toBe("/home/u/invoicetxt.exe");
    expect(bdi.querySelector(".bidi-ctl")!.getAttribute("data-ctl")).toBe("U+202E");
  });
});
