#!/usr/bin/env python3
"""Self-contained LAN server for the Character Bias Sorter (HSR & Genshin)."""

from __future__ import annotations

import json
import mimetypes
import os
import re
import socket
import urllib.parse
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
CHARACTERS_DIR = BASE_DIR / "characters"
IMAGES_DIR = BASE_DIR / "images"
SUPPORTED_IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".webp")

GAME_CONFIGS = {
    "starrail": {
        "label": "Honkai: Star Rail",
        "characters_file": CHARACTERS_DIR / "starrail.txt",
        "images_dir": IMAGES_DIR / "StarRail",
        "url_prefix": "/images/StarRail",
    },
    "genshin": {
        "label": "Genshin Impact",
        "characters_file": CHARACTERS_DIR / "genshin.txt",
        "images_dir": IMAGES_DIR / "Genshin",
        "url_prefix": "/images/Genshin",
    },
}


def ensure_workspace_files() -> None:
    """Ensure game character and image directories exist."""
    CHARACTERS_DIR.mkdir(parents=True, exist_ok=True)
    for cfg in GAME_CONFIGS.values():
        cfg["images_dir"].mkdir(parents=True, exist_ok=True)


def normalize_stem(stem: str) -> str:
    """Normalize wiki-style filenames for fallback matching."""
    s = stem.strip().lower().replace("%3f", " ")
    s = re.sub(r"^character[_\s]+", "", s)
    s = re.sub(r"[_\s]+eidolon[_\s]*\d+$", "", s)
    s = re.sub(r"[_\s]+character[_\s]+card$", "", s)
    s = s.replace("&", " and ")
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return " ".join(s.split())


def load_characters(characters_file: Path) -> list[str]:
    """Read character names from a txt file, ignoring blanks and # comments."""
    if not characters_file.exists():
        return []
    names: list[str] = []
    with characters_file.open("r", encoding="utf-8-sig") as f:
        for raw_line in f:
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue
            names.append(line)
    return names


def scan_images(images_dir: Path, url_prefix: str) -> tuple[dict[str, str], dict[str, str]]:
    """Return (exact_map, normalized_map) for supported images in images_dir."""
    exact_map: dict[str, str] = {}
    norm_map: dict[str, str] = {}
    if not images_dir.exists():
        return exact_map, norm_map

    ext_priority = {ext: idx for idx, ext in enumerate(SUPPORTED_IMAGE_EXTS)}
    candidates: list[tuple[int, Path]] = []

    for entry in images_dir.iterdir():
        if not entry.is_file():
            continue
        ext = entry.suffix.lower()
        if ext in ext_priority:
            candidates.append((ext_priority[ext], entry))

    candidates.sort(key=lambda item: (item[0], item[1].name.lower()))

    for _, path in candidates:
        encoded_name = urllib.parse.quote(path.name)
        url = f"{url_prefix}/{encoded_name}"
        exact_key = path.stem.strip().lower()
        if exact_key and exact_key not in exact_map:
            exact_map[exact_key] = url
        norm_key = normalize_stem(path.stem)
        if norm_key and norm_key not in norm_map:
            norm_map[norm_key] = url

    return exact_map, norm_map


def get_lan_ip() -> str:
    """Best-effort detection of the host's LAN IPv4 address (e.g., 192.168.x.x)."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            ip = s.getsockname()[0]
            if ip and not ip.startswith("127."):
                return ip
    except OSError:
        pass

    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, socket.AF_INET):
            ip = info[4][0]
            if ip and not ip.startswith("127."):
                return ip
    except OSError:
        pass

    return "127.0.0.1"


class SorterRequestHandler(SimpleHTTPRequestHandler):
    """HTTP handler serving static app files, game images, and /api/characters."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE_DIR), **kwargs)

    def end_headers(self) -> None:
        if self.path.startswith("/api/") or self.path.endswith((".html", ".css", ".js")) or self.path == "/":
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/characters":
            query = urllib.parse.parse_qs(parsed.query)
            mode = (query.get("mode") or query.get("game") or ["starrail"])[0].lower()
            self._handle_get_characters(mode)
            return
        super().do_GET()

    def _handle_get_characters(self, game: str) -> None:
        if game not in GAME_CONFIGS:
            self.send_error(HTTPStatus.BAD_REQUEST, f"Unknown game mode: {game}")
            return

        cfg = GAME_CONFIGS[game]
        names = load_characters(cfg["characters_file"])
        exact_map, norm_map = scan_images(cfg["images_dir"], cfg["url_prefix"])

        characters = []
        for name in names:
            url = exact_map.get(name.strip().lower()) or norm_map.get(normalize_stem(name))
            characters.append({"name": name, "imageUrl": url})

        payload = json.dumps(
            {
                "game": game,
                "label": cfg["label"],
                "characters": characters,
                "imageMap": exact_map,
            },
            ensure_ascii=False,
        ).encode("utf-8")

        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, format: str, *args) -> None:
        if args and str(args[1]).startswith(("4", "5")):
            super().log_message(format, *args)


def main() -> None:
    mimetypes.add_type("image/webp", ".webp")
    ensure_workspace_files()

    host = "0.0.0.0"
    port = int(os.environ.get("PORT", "8000"))
    lan_ip = get_lan_ip()

    server = ThreadingHTTPServer((host, port), SorterRequestHandler)
    print("\n=== Character Bias Sorter ===", flush=True)
    print(f"Local:   http://localhost:{port}", flush=True)
    print(f"LAN:     http://{lan_ip}:{port}", flush=True)
    print("Press Ctrl+C to stop.\n", flush=True)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
