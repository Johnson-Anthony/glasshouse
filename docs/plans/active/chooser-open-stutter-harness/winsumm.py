"""winsumm.py ERRFILE RUN T0 T1 T2: one line per window, each event in ms after its base time."""
import re
import sys

err, run, t0, t1, t2 = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5])
order = []
events = {}
for line in open(err, errors="replace"):
    m = re.match(r"TL-WIN (\S+) (\S+) (\d+)", line)
    if not m:
        continue
    label, what, at = m.group(1), m.group(2), int(m.group(3))
    if label not in events:
        order.append(label)
        events[label] = {}
    events[label].setdefault(what, at)
names = ["start", "new-window", "moved-tab"]
bases = [t0, t1, t2]
for k, label in enumerate(order[:3]):
    base = bases[k]
    e = events[label]
    parts = [f"{w} {e[w] - base}" for w in ("load-start", "load-finish", "locale-in", "ui-frame", "rows-frame") if w in e]
    print(f"run {run} {names[k]:<10} ({label}): " + ", ".join(parts))
if not order:
    print(f"run {run}: no TL-WIN lines")
