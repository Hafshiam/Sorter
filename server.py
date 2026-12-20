#!/usr/bin/env python3
"""Self-contained LAN server for the Character Bias Sorter (Honkai: Star Rail)."""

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
SUPPORTED_IMAGE_EXTS = (".webp", ".png", ".jpg", ".jpeg")

GAME_ID = "starrail"
GAME_LABEL = "Honkai: Star Rail"
CHARACTERS_FILE = CHARACTERS_DIR / "starrail.txt"
META_FILE = CHARACTERS_DIR / "starrail_meta.json"
STARRAIL_IMAGES_DIR = IMAGES_DIR / "StarRail"
STARRAIL_URL_PREFIX = "/images/StarRail"


def ensure_workspace_files() -> None:
    """Ensure character and Honkai: Star Rail image directories exist."""
    CHARACTERS_DIR.mkdir(parents=True, exist_ok=True)
    STARRAIL_IMAGES_DIR.mkdir(parents=True, exist_ok=True)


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


def load_character_meta(meta_file: Path) -> dict[str, dict]:
    """Read character metadata (path, type, rarity) from starrail_meta.json."""
    if not meta_file.exists():
        return {}
    try:
        with meta_file.open("r", encoding="utf-8-sig") as f:
            raw = json.load(f)
    except (OSError, json.JSONDecodeError):
        return {}
    if not isinstance(raw, dict):
        return {}

    meta_map: dict[str, dict] = {}
    for name, info in raw.items():
        if not isinstance(name, str) or not isinstance(info, dict):
            continue
        key = name.strip().lower()
        if not key:
            continue
        path_val = info.get("path")
        type_val = info.get("type")
        rarity_val = info.get("rarity")
        meta_map[key] = {
            "path": path_val.strip() if isinstance(path_val, str) and path_val.strip() else None,
            "type": type_val.strip() if isinstance(type_val, str) and type_val.strip() else None,
            "rarity": rarity_val if isinstance(rarity_val, int) else None,
        }
    return meta_map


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


def scan_starrail_assets(images_dir: Path, url_prefix: str) -> tuple[dict[str, str], dict[str, dict[str, str]]]:
    """Scan StarRail Lightcone/ and Eidolon/ folders.

    Returns:
      lc_map: lowercase character name -> Light Cone URL
      eidolon_map: lowercase character name -> {"e6": url, "e3": url, "e4": url}
    """
    lc_map: dict[str, str] = {}
    eidolon_map: dict[str, dict[str, str]] = {}
    ext_priority = {ext: idx for idx, ext in enumerate(SUPPORTED_IMAGE_EXTS)}

    lc_dir = images_dir / "Lightcone"
    if lc_dir.exists():
        lc_candidates: list[tuple[int, Path]] = []
        for entry in lc_dir.iterdir():
            if entry.is_file() and entry.suffix.lower() in ext_priority:
                lc_candidates.append((ext_priority[entry.suffix.lower()], entry))
        lc_candidates.sort(key=lambda item: (item[0], item[1].name.lower()))
        for _, path in lc_candidates:
            stem = path.stem.strip()
            if stem.upper().endswith("_LC"):
                char_key = stem[:-3].strip().lower()
                if char_key and char_key not in lc_map:
                    lc_map[char_key] = f"{url_prefix}/Lightcone/{urllib.parse.quote(path.name)}"

    eidolon_dir = images_dir / "Eidolon"
    if eidolon_dir.exists():
        eid_candidates: list[tuple[int, Path]] = []
        for entry in eidolon_dir.iterdir():
            if entry.is_file() and entry.suffix.lower() in ext_priority:
                eid_candidates.append((ext_priority[entry.suffix.lower()], entry))
        eid_candidates.sort(key=lambda item: (item[0], item[1].name.lower()))
        for _, path in eid_candidates:
            stem = path.stem.strip()
            match = re.match(r"^(.*?)_(E[346])$", stem, re.IGNORECASE)
            if match:
                char_key = match.group(1).strip().lower()
                slot = match.group(2).lower()
                if char_key:
                    slots = eidolon_map.setdefault(char_key, {})
                    if slot not in slots:
                        slots[slot] = f"{url_prefix}/Eidolon/{urllib.parse.quote(path.name)}"

    return lc_map, eidolon_map


def scan_prefixed_icons(folder: Path, url_prefix: str, prefix: str) -> dict[str, str]:
    """Scan Path/ or Type/ icons like Path_Hunt.webp or Type_Fire.webp.

    Returns:
      {display_name: url}, e.g. {"Hunt": "/images/StarRail/Path/Path_Hunt.webp"}
    """
    icon_map: dict[str, str] = {}
    if not folder.exists():
        return icon_map

    ext_priority = {ext: idx for idx, ext in enumerate(SUPPORTED_IMAGE_EXTS)}
    candidates: list[tuple[int, Path]] = []
    for entry in folder.iterdir():
        if entry.is_file() and entry.suffix.lower() in ext_priority:
            candidates.append((ext_priority[entry.suffix.lower()], entry))
    candidates.sort(key=lambda item: (item[0], item[1].name.lower()))

    seen_lower: set[str] = set()
    pattern = re.compile(rf"^{re.escape(prefix)}[_\s]+(.+)$", re.IGNORECASE)
    for _, path in candidates:
        stem = path.stem.strip()
        match = pattern.match(stem)
        label = match.group(1).strip() if match else stem
        key = label.lower()
        if key and key not in seen_lower:
            seen_lower.add(key)
            icon_map[label] = f"{url_prefix}/{urllib.parse.quote(path.name)}"

    return icon_map


def scan_loading_backgrounds(folder: Path, url_prefix: str) -> list[dict[str, str]]:
    """Scan Loading/ banners like Loading_Background_Jarilo-VI.webp."""
    if not folder.exists():
        return []

    ext_priority = {ext: idx for idx, ext in enumerate(SUPPORTED_IMAGE_EXTS)}
    candidates: list[tuple[int, Path]] = []
    for entry in folder.iterdir():
        if entry.is_file() and entry.suffix.lower() in ext_priority:
            candidates.append((ext_priority[entry.suffix.lower()], entry))
    candidates.sort(key=lambda item: (item[0], item[1].name.lower()))

    seen_labels: set[str] = set()
    results: list[dict[str, str]] = []
    for _, path in candidates:
        stem = path.stem.strip()
        cleaned = re.sub(r"^loading_background_", "", stem, flags=re.IGNORECASE)
        label = cleaned.replace("_", " ").strip() or stem
        if label.lower() in seen_labels:
            continue
        seen_labels.add(label.lower())
        results.append(
            {
                "name": stem,
                "label": label,
                "url": f"{url_prefix}/{urllib.parse.quote(path.name)}",
            }
        )
    return results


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
        path = urllib.parse.urlparse(self.path).path
        if path.startswith("/api/") or path.endswith((".html", ".css", ".js")) or path == "/":
            self.send_header("Cache-Control", "no-store")
        elif path.startswith("/images/"):
            self.send_header("Cache-Control", "public, max-age=86400")
        super().end_headers()

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/characters":
            query = urllib.parse.parse_qs(parsed.query)
            mode = (query.get("mode") or query.get("game") or [GAME_ID])[0].lower()
            if mode != GAME_ID:
                self.send_error(HTTPStatus.BAD_REQUEST, f"Unsupported game mode: {mode}")
                return
            self._handle_get_characters()
            return
        super().do_GET()

    def _handle_get_characters(self) -> None:
        names = load_characters(CHARACTERS_FILE)
        meta_map = load_character_meta(META_FILE)
        exact_map, norm_map = scan_images(STARRAIL_IMAGES_DIR, STARRAIL_URL_PREFIX)
        lc_map, eidolon_map = scan_starrail_assets(STARRAIL_IMAGES_DIR, STARRAIL_URL_PREFIX)

        path_icons = scan_prefixed_icons(STARRAIL_IMAGES_DIR / "Path", f"{STARRAIL_URL_PREFIX}/Path", "Path")
        type_icons = scan_prefixed_icons(STARRAIL_IMAGES_DIR / "Type", f"{STARRAIL_URL_PREFIX}/Type", "Type")
        loading_bgs = scan_loading_backgrounds(STARRAIL_IMAGES_DIR / "Loading", f"{STARRAIL_URL_PREFIX}/Loading")

        path_icons_lower = {k.lower(): v for k, v in path_icons.items()}
        type_icons_lower = {k.lower(): v for k, v in type_icons.items()}

        characters = []
        for name in names:
            key = name.strip().lower()
            eidolons = eidolon_map.get(key, {})
            lc_url = lc_map.get(key)
            meta = meta_map.get(key, {})
            char_path = meta.get("path")
            char_type = meta.get("type")
            char_rarity = meta.get("rarity")

            url = (
                exact_map.get(key)
                or norm_map.get(normalize_stem(name))
                or eidolons.get("e4")
                or eidolons.get("e6")
                or eidolons.get("e3")
                or lc_url
            )
            characters.append(
                {
                    "name": name,
                    "imageUrl": url,
                    "lightconeUrl": lc_url,
                    "path": char_path,
                    "type": char_type,
                    "rarity": char_rarity,
                    "pathIconUrl": path_icons_lower.get(char_path.lower()) if char_path else None,
                    "typeIconUrl": type_icons_lower.get(char_type.lower()) if char_type else None,
                    "eidolons": {
                        "e6": eidolons.get("e6"),
                        "e3": eidolons.get("e3"),
                        "e4": eidolons.get("e4"),
                    },
                }
            )

        payload = json.dumps(
            {
                "game": GAME_ID,
                "label": GAME_LABEL,
                "characters": characters,
                "imageMap": exact_map,
                "paths": path_icons,
                "types": type_icons,
                "loadingBackgrounds": loading_bgs,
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
