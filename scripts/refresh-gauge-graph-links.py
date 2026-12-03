#!/usr/bin/env python3
"""Collect published BoM graph links, without guessing paths from station IDs.

This static reference contains links only, never readings. Fetch the Queensland
river-height index, its twelve published bulletins, then each linked plot page.
Keep only the matching PNG explicitly embedded in that station's plot page.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import tempfile
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
INDEX = "https://www.bom.gov.au/qld/flood/rain_river.shtml"
PLOT = re.compile(r"^/fwo/(IDQ\d{5})/\1\.(\d{6})\.plt\.shtml$")
IMAGE = re.compile(r"^/fwo/(IDQ\d{5})/\1\.(\d{6})\.png$")
PRODUCTS = {f"IDQ{n}" for n in range(60285, 60297)}


def public_url(value, base):
    url = urlsplit(urljoin(base, value))
    if (url.scheme not in ("http", "https") or url.hostname not in ("bom.gov.au", "www.bom.gov.au")
            or url.username or url.password or url.port or url.fragment):
        return None
    return url._replace(scheme="https", netloc="www.bom.gov.au").geturl()


class Links(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.links = []
        self.images = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "a" and attrs.get("href"):
            self.links.append(attrs["href"])
        if tag == "img" and attrs.get("src"):
            self.images.append(attrs["src"])


def parse(text):
    parser = Links()
    parser.feed(text)
    return parser


def bulletin_links(text):
    result = {}
    for raw in parse(text).links:
        url = public_url(raw, INDEX)
        if not url:
            continue
        parts = urlsplit(url)
        match = re.fullmatch(r"(IDQ\d{5})\.html", parts.query)
        if parts.path == "/cgi-bin/wrap_fwo.pl" and match and match[1] in PRODUCTS:
            result[match[1]] = url
    if set(result) != PRODUCTS:
        raise ValueError("BoM index does not contain all twelve Queensland river-height bulletins")
    return [result[product] for product in sorted(result)]


def plot_links(text, bulletin):
    result = set()
    for raw in parse(text).links:
        url = public_url(raw, bulletin)
        if url and not urlsplit(url).query and PLOT.fullmatch(urlsplit(url).path):
            result.add(url)
    return result


def graph_link(text, page):
    station = PLOT.fullmatch(urlsplit(page).path)
    if not station:
        raise ValueError("Unsupported BoM plot page")
    result = set()
    for raw in parse(text).images:
        url = public_url(raw, page)
        match = IMAGE.fullmatch(urlsplit(url).path) if url else None
        if match and not urlsplit(url).query and match.groups() == station.groups():
            result.add(url)
    if len(result) != 1:
        raise ValueError("Plot page has no unambiguous matching graph image")
    return result.pop()


def build(fetch, workers=6):
    bulletins = bulletin_links(fetch(INDEX))
    pages = {}
    for bulletin in bulletins:
        links = plot_links(fetch(bulletin), bulletin)
        if not links:
            raise ValueError("River-height bulletin has no recognised station links: " + bulletin)
        for page in links:
            pages.setdefault(page, []).append(bulletin)
    entries, unavailable = {}, []
    print(f"Found {len(pages)} published station plot pages across {len(bulletins)} bulletins.", flush=True)

    def resolve(page):
        return page, graph_link(fetch(page), page)

    with ThreadPoolExecutor(max_workers=workers) as pool:
        jobs = {pool.submit(resolve, page): page for page in sorted(pages)}
        for completed, done in enumerate(as_completed(jobs), 1):
            page = jobs[done]
            try:
                page, graph = done.result()
                station_id = PLOT.fullmatch(urlsplit(page).path)[2]
                entries.setdefault(station_id, []).append({"id": station_id, "graphUrl": graph,
                    "sourceUrl": page, "bulletins": sorted(pages[page])})
            except Exception as error:
                unavailable.append({"sourceUrl": page, "reason": str(error)})
            if completed % 100 == 0 or completed == len(jobs):
                print(f"Checked {completed}/{len(jobs)} plot pages; {len(unavailable)} unavailable.", flush=True)
    stations, ambiguous = [], []
    for station_id, candidates in sorted(entries.items()):
        if len({row["graphUrl"] for row in candidates}) != 1:
            ambiguous.append(station_id)
            continue
        stations.append(candidates[0])
    if not stations:
        raise ValueError("No published BoM graph links were verified; reference not replaced")
    return {"schemaVersion": 1, "retrievedUtc": datetime.now(timezone.utc).isoformat(),
        "source": INDEX, "bulletins": bulletins, "stationCount": len(stations),
        "linkBasis": "Matching PNG explicitly embedded in each published BoM station plot page",
        "stations": stations, "unavailablePages": sorted(unavailable, key=lambda row: row["sourceUrl"]),
        "ambiguousStationIds": ambiguous}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache-dir", type=Path)
    parser.add_argument("--output", type=Path, default=ROOT / "data/gauge-graph-links.json")
    parser.add_argument("--workers", type=int, default=6)
    args = parser.parse_args()
    if not 1 <= args.workers <= 8:
        raise ValueError("Use one to eight download workers")
    cache = args.cache_dir or Path(tempfile.mkdtemp(prefix="mapping-bom-graph-links-"))
    cache.mkdir(parents=True, exist_ok=True)

    def fetch(url):
        path = cache / (hashlib.sha256(url.encode()).hexdigest() + ".html")
        if path.exists():
            return path.read_text(encoding="utf-8")
        with urlopen(Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=20) as response:
            text = response.read().decode("utf-8")
        path.write_text(text, encoding="utf-8")
        return text

    data = build(fetch, args.workers)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    temp = args.output.with_suffix(".tmp")
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temp.replace(args.output)
    print(f"Verified {data['stationCount']} BoM graph links; "
          f"{len(data['unavailablePages'])} unavailable plot pages; "
          f"{len(data['ambiguousStationIds'])} ambiguous stations.", flush=True)


if __name__ == "__main__":
    main()
