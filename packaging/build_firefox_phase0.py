"""Phase 0 minimal Firefox MV3 build (Windows only, version 1.3.99 in build only)."""
import copy
import hashlib
import json
from pathlib import Path
import shutil
import zipfile

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parent
EXT_SRC = REPO_ROOT / "extension"
OUT_ROOT = HERE / "output"
STAGE_DIR = OUT_ROOT / "firefox-phase0"

FIREFOX_ID = "mediagrab@elo0008.github.io"
PHASE0_VERSION = "1.3.99"
MIN_FIREFOX_VERSION = "140.0"
NATIVE_HOST_NAME = "com.media_grabber.host"
XPI_PATH = OUT_ROOT / f"MediaGrab-firefox-{PHASE0_VERSION}-phase0.xpi"
HOST_MANIFEST_OUT = OUT_ROOT / f"{NATIVE_HOST_NAME}.firefox.json"

IGNORE_NAMES = {"manifest.json", ".DS_Store", "Thumbs.db", "__pycache__"}


def build_manifest(chrome_manifest):
    manifest = copy.deepcopy(chrome_manifest)
    manifest["version"] = PHASE0_VERSION
    manifest.pop("key", None)

    manifest["background"] = {
        "scripts": ["config.js", "media.js", "history.js", "background.js"]
    }

    options_page = manifest.pop("options_page", None)
    if options_page and "options_ui" not in manifest:
        manifest["options_ui"] = {"page": options_page, "open_in_tab": True}

    manifest["browser_specific_settings"] = {
        "gecko": {
            "id": FIREFOX_ID,
            "strict_min_version": MIN_FIREFOX_VERSION,
            "data_collection_permissions": {
                "required": ["browsingActivity", "websiteContent"],
            },
        }
    }
    return manifest


def main():
    chrome_manifest = json.loads((EXT_SRC / "manifest.json").read_text(encoding="utf-8"))
    ff_manifest = build_manifest(chrome_manifest)

    if STAGE_DIR.exists():
        shutil.rmtree(STAGE_DIR)
    STAGE_DIR.mkdir(parents=True, exist_ok=True)

    for item in sorted(EXT_SRC.rglob("*")):
        rel = item.relative_to(EXT_SRC)
        if any(part in IGNORE_NAMES for part in rel.parts):
            continue
        dst = STAGE_DIR / rel
        if item.is_dir():
            dst.mkdir(parents=True, exist_ok=True)
        elif item.is_file():
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(item, dst)

    (STAGE_DIR / "manifest.json").write_text(
        json.dumps(ff_manifest, indent=2) + "\n", encoding="utf-8"
    )

    OUT_ROOT.mkdir(parents=True, exist_ok=True)
    files = sorted(p for p in STAGE_DIR.rglob("*") if p.is_file())
    with zipfile.ZipFile(XPI_PATH, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for p in files:
            arcname = p.relative_to(STAGE_DIR).as_posix()
            info = zipfile.ZipInfo(arcname, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            zf.writestr(info, p.read_bytes())

    host_manifest = {
        "name": NATIVE_HOST_NAME,
        "description": "MediaGrab companion (Firefox Phase 0 dev test)",
        "path": str((REPO_ROOT / "companion" / "run_host.bat").resolve()),
        "type": "stdio",
        "allowed_extensions": [FIREFOX_ID],
    }
    HOST_MANIFEST_OUT.write_text(json.dumps(host_manifest, indent=2) + "\n", encoding="utf-8")

    sha = hashlib.sha256(XPI_PATH.read_bytes()).hexdigest()
    print(f"Chrome source manifest version (unchanged): {chrome_manifest['version']}")
    print(f"Firefox Phase 0 staged: {STAGE_DIR}")
    print(f"Firefox Phase 0 XPI:    {XPI_PATH}")
    print(f"SHA-256:                {sha}")
    print(f"Dev host manifest:      {HOST_MANIFEST_OUT}")


if __name__ == "__main__":
    main()
