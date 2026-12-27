#!/usr/bin/env python3
"""Build the index behind the docs command palette (website-src/docs/search.js).

    python tools/search_index.py build    add missing anchors to the docs pages, write search-index.json
    python tools/search_index.py check    fail if the pages or the index are out of date

The index is read from the pages themselves: tools and categories from reference.html, one entry per
heading on the other docs pages, one per agent skill and per routeros-lsp rule. Run it after any docs
change. Standard library only.
"""
from __future__ import annotations

import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

DOCS = Path(__file__).resolve().parent.parent / "website-src" / "docs"
OUT = DOCS / "search-index.json"
PAGES = {
    "index.html": "Installation", "configure.html": "Integrations", "reference.html": "API reference",
    "api-coverage.html": "API coverage", "examples.html": "Examples", "articles.html": "Articles",
    "contributing.html": "Contributing", "lsp.html": "Language server", "lsp-rules.html": "Diagnostic rules",
    "skills.html": "Agent skills",
}
# reference category -> the agent skills that teach the same ground
SKILLS = {
    "safe-mode": ["fundamentals"], "dhcp": ["dhcp"], "dns": ["dns"], "firewall": ["firewall"], "ipv6-firewall": ["firewall"],
    "nat": ["firewall"], "firewall-raw": ["firewall"], "address-list": ["firewall"], "connection-tracking": ["firewall"],
    "interfaces": ["ethernet"], "vlan": ["bridging-switching"], "bridge": ["bridging-switching", "switch-chip"],
    "wireguard": ["vpn"], "wireless": ["wireless"], "capsman": ["wireless"], "poe": ["hardware"], "ip-address": ["ip-addressing"],
    "ipv6-address": ["ip-addressing"], "ip-pool": ["ip-addressing"], "neighbors": ["ip-addressing"], "ip-services": ["management-tools"],
    "logs": ["diagnostics-monitoring"], "netwatch": ["diagnostics-monitoring"], "diagnostics": ["diagnostics-monitoring", "troubleshooting"],
    "queue": ["queues"], "routes": ["routing"], "system": ["system-utilities"], "certificates": ["certificates"],
    "ntp": ["system-utilities"], "scheduler": ["scripting"], "backup": ["initial-setup"], "users": ["users-aaa"],
    "ipsec": ["ipsec"], "ppp": ["vpn", "users-aaa"],
}
VOID = {"area", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "wbr"}


class Node:
    def __init__(self, tag, attrs, parent, line=0, col=0):
        self.tag, self.attrs, self.parent, self.pos = tag, dict(attrs), parent, (line, col)
        self.kids: list = []

    @property
    def cls(self):
        return (self.attrs.get("class") or "").split()

    def text(self):
        return re.sub(r"\s+", " ", "".join(k if isinstance(k, str) else " " + k.text() + " " if k.tag in ("div", "p", "li", "tr", "td") else k.text() for k in self.kids)).strip()

    def walk(self):
        for k in self.kids:
            if isinstance(k, Node):
                yield k
                yield from k.walk()

    def find(self, tag=None, cls=None):
        return [n for n in self.walk() if (tag is None or n.tag == tag) and (cls is None or cls in n.cls)]


class Tree(HTMLParser):
    def __init__(self, src):
        super().__init__(convert_charrefs=True)
        self.root = self.cur = Node("root", [], None)
        self.feed(src)

    def handle_starttag(self, tag, attrs):
        node = Node(tag, attrs, self.cur, *self.getpos())
        self.cur.kids.append(node)
        if tag not in VOID:
            self.cur = node

    def handle_startendtag(self, tag, attrs):
        self.cur.kids.append(Node(tag, attrs, self.cur, *self.getpos()))

    def handle_endtag(self, tag):
        n = self.cur
        while n.parent and n.tag != tag:
            n = n.parent
        if n.parent:
            self.cur = n.parent

    def handle_data(self, data):
        self.cur.kids.append(data)


def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:60] or "section"


def main_of(tree):
    return (tree.root.find("main") or [tree.root])[0]


def anchored(name, src):
    """Return src with an id on every h2/h3 in <main>, and on every tool block of the reference."""
    tree = Tree(src)
    used = {n.attrs["id"] for n in tree.root.walk() if n.attrs.get("id")}
    starts = [0]
    for line in src.splitlines(keepends=True):
        starts.append(starts[-1] + len(line))
    edits = []

    def give(node, wanted):
        new, i = wanted, 2
        while new in used:
            new, i = f"{wanted}-{i}", i + 1
        used.add(new)
        at = starts[node.pos[0] - 1] + node.pos[1] + 1 + len(node.tag)
        edits.append((at, f' id="{new}"'))

    for n in main_of(tree).walk():
        if n.attrs.get("id"):
            continue
        in_entry = n.parent.attrs.get("class") == "sk-h"
        if n.tag in ("h2", "h3") and not in_entry:
            give(n, slug(n.text()))
        elif name == "reference.html" and n.tag == "div" and "tool" in n.cls:
            names = n.find("span", "tname")
            if names:
                give(n, "tool-" + re.split(r"[\s·/,]+", names[0].text())[0])
    for at, text in sorted(edits, reverse=True):
        src = src[:at] + text + src[at:]
    return src


def clip(text, n=220):
    return text if len(text) <= n else text[:n].rsplit(" ", 1)[0] + "…"


def build():
    pages = {p: anchored(p, (DOCS / p).read_text()) for p in PAGES}
    trees = {p: main_of(Tree(s)) for p, s in pages.items()}
    entries: list[dict] = []

    # --- reference: categories and tools
    ref = trees["reference.html"]
    cat, area, tools, cats = None, "", {}, {}
    for n in ref.walk():
        if "area-eyebrow" in n.cls:
            area = n.find("a")[0].text()
        elif n.tag == "h2" and n.parent.parent and "section-hd" in n.parent.parent.cls:
            short = re.split(r" — ", n.text())[0]
            intro = " ".join(p.text() for p in n.parent.find("p", "section-intro"))
            cat = {"t": short, "k": "category", "u": "reference.html#" + n.attrs["id"], "s": f"{area} area", "d": clip(intro),
                   "x": f"{n.text()} {intro}", "c": n.attrs["id"]}
            cats[n.attrs["id"]] = cat
            entries.append(cat)
        elif cat and n.tag == "div" and "tool" in n.cls:
            tn = n.find("span", "tname")
            if not tn:
                continue
            body = n.find("div", "tool-body")
            desc = " ".join(p.text() for p in (body[0].find("p") if body else []))
            params = [p.text() for p in n.find("span", "pname")]
            params = [x for p in params for x in re.split(r" · ", p) if re.fullmatch(r"\w+", x)]
            example = n.find("div", "ex")
            for name in (x.strip() for x in re.split(r"[·/,]", tn[0].text())):  # prose titles have spaces
                if re.fullmatch(r"[a-z][a-z0-9_]+", name):
                    tools[name] = {"t": name, "k": "tool", "u": "reference.html#" + n.attrs["id"], "s": cat["t"], "d": clip(desc),
                                   "p": params, "x": " ".join(e.text() for e in example)[:200], "c": cat["c"]}
        elif cat and n.tag == "code" and "mono" in n.cls:  # tools listed only in a table
            name = n.text()
            if re.fullmatch(r"[a-z]+(_[a-z0-9]+)+", name):
                tools.setdefault(name, {"t": name, "k": "tool", "u": "reference.html#" + cat["c"], "s": cat["t"], "d": cat["d"], "p": [], "x": "", "c": cat["c"]})
    entries += tools.values()

    # --- guides: one entry per heading of the other pages, with the text under it
    for page, title in PAGES.items():
        if page == "reference.html":
            continue
        current = None
        for n in trees[page].walk():
            if n.tag in ("h2", "h3") and n.attrs.get("id") and n.parent.attrs.get("class") != "sk-h":
                current = {"t": n.text(), "k": "guide", "u": f"{page}#{n.attrs['id']}", "s": title, "d": "", "x": ""}
                entries.append(current)
            elif "sk" in n.cls and n.tag == "article":
                sid = n.attrs["id"]
                cover = n.find("p", "sk-cv")[0].text()
                entries.append({"t": sid, "k": "skill", "u": f"{page}#{sid}", "s": title, "d": clip(cover), "x": cover})
                current = None
            elif n.tag == "li" and "rule" in n.cls:
                text = n.text()
                entries.append({"t": n.attrs["id"].replace("-", "/", 1), "k": "rule", "u": f"{page}#{n.attrs['id']}", "s": title, "d": clip(text), "x": text})
                current = None
            elif current and n.tag in ("p", "li", "pre", "tr"):
                text = n.text()
                if not current["d"] and n.tag in ("p", "li"):
                    current["d"] = clip(text)
                if len(current["x"]) < 1500:
                    current["x"] += " " + text[:1500]
        if not any(e["u"].startswith(page + "#") for e in entries):
            entries.append({"t": title, "k": "guide", "u": page, "s": title, "d": "", "x": ""})

    # --- related content: guides that mention a tool, skills that cover its category
    guides = [e for e in entries if e["k"] == "guide"]
    skills = {e["t"]: e for e in entries if e["k"] == "skill"}
    index_of = {id(e): i for i, e in enumerate(entries)}
    for e in entries:
        if e["k"] not in ("tool", "category"):
            continue
        rel = [skills["routeros-" + s] for s in SKILLS.get(e["c"], []) if "routeros-" + s in skills]
        if e["k"] == "tool":
            word = re.compile(rf"(?<![a-z0-9_]){e['t']}(?![a-z0-9_])")
            rel = [g for g in guides if word.search(g["x"])][:3] + rel
        e["r"] = [index_of[id(r)] for r in rel]
    for e in entries:
        e.pop("c", None)
    assert set(SKILLS) <= set(cats), f"unknown categories in SKILLS: {set(SKILLS) - set(cats)}"
    return pages, json.dumps(entries, ensure_ascii=False, separators=(",", ":")) + "\n"


def run(mode):
    pages, index = build()
    stale = [p for p, s in pages.items() if (DOCS / p).read_text() != s]
    if not OUT.exists() or OUT.read_text() != index:
        stale.append(OUT.name)
    if mode == "check":
        sys.exit(f"out of date: {', '.join(stale)}" if stale else 0)
    for p, s in pages.items():
        (DOCS / p).write_text(s)
    OUT.write_text(index)
    kinds = {}
    for e in json.loads(index):
        kinds[e["k"]] = kinds.get(e["k"], 0) + 1
    print(f"{OUT.name}: {kinds}, {len(index) // 1024} KB; updated {stale or 'nothing'}")


if __name__ == "__main__":
    run(sys.argv[1] if len(sys.argv) > 1 else "build")
