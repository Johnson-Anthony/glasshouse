// The dialog a copy's question becomes: what it says for each kind of entry
// and which answers it offers. The asking itself (the queue, the focus) is
// in dialogs/queue.dom.test.tsx.
import { describe, expect, it } from "vitest";
import { itemDialog, parseItemQuestion, type ItemQuestion } from "./itemQuestion";

const q = (over: Partial<ItemQuestion>): ItemQuestion => ({
  kind: "link", action: "copy", path: "/home/me/src/sub/latest", to: "/media/usb/src/sub/latest",
  message: "", detail: "", canFollow: true, noLinks: true, ...over,
});
const ids = (d: { choices: Array<{ id: string }> }) => d.choices.map(c => c.id);

describe("parseItemQuestion", () => {
  it("reads what the backend sends", () => {
    expect(parseItemQuestion({
      kind: "name", action: "move", path: "/a/b:c", to: "/usb/b:c", message: "m", detail: "d", canFollow: false, noLinks: false, skipped: 2,
    })).toEqual({ kind: "name", action: "move", path: "/a/b:c", to: "/usb/b:c", message: "m", detail: "d", canFollow: false, noLinks: false });
  });

  it("is null for anything else, so nothing is answered by guesswork", () => {
    for (const bad of [null, "skip", 3, {}, { kind: "weird", path: "/a", to: "/b" }, { kind: "link", path: 1, to: "/b" }, { kind: "link", path: "/a" }]) {
      expect(parseItemQuestion(bad)).toBeNull();
    }
  });
});

describe("itemDialog", () => {
  it("offers a link's target when it has one, and skip is what Enter picks", () => {
    const d = itemDialog(q({}), false);
    expect(d.title).toBe("can't copy a link");
    expect(d.message).toBe(
      '"latest" is a link, and the drive it\'s going to can\'t hold links.\n' +
      "In /home/me/src/sub\n\n" +
      "copy target: what it points to is copied in its place, and the copy goes on.\n" +
      "skip: it's left out, and the copy goes on.\n" +
      "cancel copy: stops here, and removes what was copied of this item.",
    );
    expect(ids(d)).toEqual(["skip-all", "follow-all", "follow", "skip"]);
    expect(d.choices.map(c => c.label)).toEqual(["skip all links", "copy all targets", "copy target", "skip"]);
    expect(d.choices.filter(c => c.primary).map(c => c.id)).toEqual(["skip"]);
    expect(d.cancelLabel).toBe("cancel copy");
  });

  it("only skips a link that leads nowhere it can copy", () => {
    const d = itemDialog(q({ canFollow: false }), false);
    expect(ids(d)).toEqual(["skip-all", "skip"]);
    expect(d.message).toContain("What it points to is missing, or holds this very folder");
  });

  it("gives the system's reason for a link that failed, and on Windows what it takes", () => {
    const d = itemDialog(q({
      noLinks: false, path: "C:\\src\\latest", to: "D:\\src\\latest",
      message: "A required privilege is not held by the client.",
    }), true);
    expect(d.message.split("\n").slice(0, 3)).toEqual([
      '"latest" is a link, and it couldn\'t be made there. A required privilege is not held by the client.',
      "Windows makes links only with Developer Mode on, or for an app run as administrator.",
      "In C:\\src",
    ]);
  });

  it("says what's wrong with a name in winNames' words, for a move too", () => {
    const d = itemDialog(q({ kind: "name", action: "move", path: "/home/me/src/what?.txt", canFollow: false, noLinks: false }), false);
    expect(d.title).toBe("can't move this name");
    expect(d.message).toBe(
      '"what?.txt": a name can\'t contain ? on the drive it\'s going to.\n' +
      "In /home/me/src\n\n" +
      "skip: it stays where it is, and the move goes on.\n" +
      "cancel move: stops here. Everything of this item stays where it was.",
    );
    expect(d.choices.map(c => c.label)).toEqual(["skip all such names", "skip"]);
    expect(d.cancelLabel).toBe("cancel move");
    expect(itemDialog(q({ kind: "name", path: "C:\\src\\con.txt" }), true).message)
      .toContain('"con.txt": "con" is a reserved name on Windows.');
  });

  it("names a special file as what it is, and passes on any other error", () => {
    const pipe = itemDialog(q({ kind: "special", path: "/run/app/pipe", canFollow: false, noLinks: false }), false);
    expect(pipe.title).toBe("can't copy a special file");
    expect(pipe.message.startsWith('"pipe" is a pipe, a socket or a device, not a file with contents.\nIn /run/app\n')).toBe(true);
    expect(pipe.choices[0].label).toBe("skip all special files");
    const err = itemDialog(q({ kind: "error", message: 'Couldn\'t copy "secret.txt" because you don\'t have permission.', canFollow: false }), false);
    expect(err.title).toBe("can't copy one item");
    expect(err.message.split("\n")[0]).toBe('Couldn\'t copy "secret.txt" because you don\'t have permission.');
    expect(err.choices[0].label).toBe("skip all that fail");
  });
});
