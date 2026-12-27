"""Refresh web/data/news.json from the same YouTube feeds the phone app reads.

No API key needed (public channel RSS). Run from the repo root or the web folder:

    python tools/refresh_news.py            # writes data/news.json
    python tools/refresh_news.py --out data/news.json --limit 12

Optional: add it to a scheduled GitHub Action (see README) or Windows Task
Scheduler so the car screen's NEWS list stays fresh.
"""
import argparse
import datetime as dt
import json
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

# Default channels from the phone app (news/NewsRepository.kt).
CHANNELS = [
    ("UC5WjFrtBdufl6CZojX3D8dQ", "Tesla"),
    ("UCr7nsg_hE_t06057x51g_Fg", "Tesla Tutorials"),
    ("UCcOIZzJgLCyMPILY7-1Vsdg", "Electrek"),
    ("UCgY_B6vi2610bBkXFwCxcTg", "Teslarati"),
]
FEED = "https://www.youtube.com/feeds/videos.xml?channel_id={}"
NS = {
    "atom": "http://www.w3.org/2005/Atom",
    "yt": "http://www.youtube.com/xml/schemas/2015",
    "media": "http://search.yahoo.com/mrss/",
}


def fetch(channel_id):
    url = FEED.format(channel_id)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 SargeTeslaWebNews/1.0"})
    with urllib.request.urlopen(req, timeout=25) as resp:
        return resp.read()


def parse(channel_name, channel_id, xml_bytes):
    root = ET.fromstring(xml_bytes)
    items = []
    for entry in root.findall("atom:entry", NS):
        title = (entry.findtext("atom:title", "", NS) or "").strip()
        link_el = entry.find("atom:link", NS)
        link = link_el.get("href") if link_el is not None else ""
        published = entry.findtext("atom:published", "", NS) or ""
        if not title or not link:
            continue
        items.append({
            "title": title,
            "url": link,
            "channel": channel_name,
            "channel_id": channel_id,
            "published": published,
        })
    return items


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(Path(__file__).resolve().parent.parent / "data" / "news.json"))
    ap.add_argument("--limit", type=int, default=12, help="items per channel")
    args = ap.parse_args()

    articles = []
    errors = []
    for channel_id, name in CHANNELS:
        try:
            items = parse(name, channel_id, fetch(channel_id))
            articles.extend(items[: args.limit])
        except Exception as exc:  # keep going; one dead feed should not blank the page
            errors.append(f"{name}: {exc}")

    articles.sort(key=lambda a: a.get("published", ""), reverse=True)
    payload = {
        "updated": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "articles": articles[:60],
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"wrote {out} ({len(payload['articles'])} articles)")
    for err in errors:
        print("  feed error:", err, file=sys.stderr)
    return 0 if articles else 1


if __name__ == "__main__":
    sys.exit(main())
