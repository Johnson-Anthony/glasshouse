#!/usr/bin/env python3
"""summ.py OUTDIR [--full]: one line per run from the chooser's timeline log lines.

Prints the first-paint time, the largest gap between two consecutive marks, and
the marks around it. With --full, every mark.
"""
import glob
import re
import sys

out = sys.argv[1]
full = "--full" in sys.argv
keys = ["built", "p:script", "p:request-in", "p:render-call", "p:commit", "p:mount", "show", "draw1", "p:vis-visible", "p:loading", "p:listed", "painted"]
rows = []
files = sorted(glob.glob(out + "/run-*.err"), key=lambda f: int(re.search(r"run-(\d+)", f).group(1)))
for f in files:
    n = int(re.search(r"run-(\d+)", f).group(1))
    text = open(f, errors="replace").read()
    fp = re.search(r"first paint (\d+) ms after the call \((\d+) ms after this process started; shown (\d+) ms before", text)
    tl = re.search(r"timeline (.*)", text)
    if not tl:
        print(f"run {n:2}: no timeline ({'first paint ' + fp.group(1) if fp else 'no first paint'})")
        continue
    marks = []
    for part in tl.group(1).split(", "):
        name, t = part.rsplit(" ", 1)
        marks.append((name, int(t)))
    gap = max(((marks[i + 1][1] - marks[i][1], marks[i][0], marks[i + 1][0]) for i in range(len(marks) - 1)), default=(0, "", ""))
    d = {}
    for name, t in marks:
        base = re.sub(r"-(hidden|visible)$", "", name) if name.startswith(("p:script", "p:mount")) else name
        d.setdefault(base, t)
    cols = " ".join(f"{k.replace('p:', '')}={d.get(k, '-')}" for k in keys)
    call = fp.group(1) if fp else "-"
    print(f"run {n:2}: call→painted {call:>5} | {cols} | biggest gap {gap[0]} ms: {gap[1]} → {gap[2]}")
    if full:
        print("        " + ", ".join(f"{a} {b}" for a, b in marks))
    rows.append((int(call) if fp else None, d))
vals = sorted(r[0] for r in rows if r[0] is not None)
if vals:
    print(f"{len(vals)} runs: min {vals[0]}, median {vals[len(vals) // 2]}, max {vals[-1]} ms after the call; over 1000 ms: {sum(v > 1000 for v in vals)}")
    for k in ("show", "p:listed", "painted"):
        ks = sorted(r[1][k] for r in rows if k in r[1])
        if ks:
            print(f"  {k}: min {ks[0]}, median {ks[len(ks) // 2]}, max {ks[-1]} ms after process start")
