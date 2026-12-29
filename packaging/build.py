"""Run with 64-bit CPython 3.14.3 on Windows."""
import ast
import hashlib
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import zipfile

import build_firefox

HERE = Path(__file__).resolve().parent
os.chdir(HERE)
CACHE = HERE / ".build"
PY = CACHE / "Scripts/python.exe"
APP = CACHE / "dist/MediaGrab"
ISCC = Path(os.environ["LOCALAPPDATA"]) / "Programs/Inno Setup 6/ISCC.exe"


def run(*args):
    subprocess.run(args, check=True, stdin=subprocess.DEVNULL, timeout=1200)


FFMPEG = "ffmpeg-9.1-essentials_build.zip"


def fetch():
    for name, (url, expected) in json.loads(Path("tools.json").read_text()).items():
        if name == FFMPEG:
            continue  # Acquired directly from Gyan on the end user's machine.
        target = CACHE / name
        if not target.exists():
            temp = target.with_suffix(".download")
            run("curl.exe", "--proto", "=https", "--proto-redir", "=https",
                "-fsSL", "--retry", "2", url, "-o", temp)
            temp.replace(target)
        with target.open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != expected:
                raise RuntimeError("Checksum mismatch. Remove cached " + name + " and retry.")


def freeze():
    # Include stdlib dependencies of the separately updatable official zipapp.
    imports = set()
    with zipfile.ZipFile(CACHE / "yt-dlp") as archive:
        for path in archive.namelist():
            if path.endswith(".py"):
                for node in ast.walk(ast.parse(archive.read(path))):
                    if isinstance(node, ast.Import):
                        imports.update(a.name for a in node.names)
                    if isinstance(node, ast.ImportFrom) and not node.level:
                        imports.add(node.module)
    hidden = ["--hidden-import=" + name for name in sorted(imports - {"collections.abc"})
              if name.split(".")[0] in sys.stdlib_module_names]
    run(PY, "-m", "PyInstaller", "--noconfirm", "--noupx", "--onedir", "--console",
        "--name", "MediaGrab", "--distpath", CACHE / "dist", "--workpath", CACHE / "work",
        "--specpath", CACHE, "--log-level", "WARN", *hidden, HERE.parent / "companion/host.py")
    shutil.copyfile(APP / "MediaGrab.exe", APP / "yt-dlp.exe")
    shutil.copyfile(CACHE / "yt-dlp", APP / "yt-dlp.zip")


def build_guide():
    # Use the Windows desktop framework already present on Windows 10/11.
    framework = Path(os.environ["SystemRoot"]) / "Microsoft.NET/Framework64/v4.0.30319"
    icons = HERE.parent / "extension/icons"
    images = [(n, (icons / f"mediagrab-{n}.png").read_bytes()) for n in (16, 32, 48, 128)]
    # The Start menu reads the executable icon before the guide opens.
    with (CACHE / "guide.ico").open("wb") as icon:
        icon.write(struct.pack("<HHH", 0, 1, len(images)))
        offset = 6 + 16 * len(images)
        for size, data in images:
            icon.write(struct.pack("<BBBBHHII", size, size, 0, 0, 1, 32, len(data), offset))
            offset += len(data)
        for _, data in images:
            icon.write(data)
    refs = ["WindowsBase", "PresentationCore", "PresentationFramework"]
    run(framework / "csc.exe", "/nologo", "/target:winexe", "/optimize+",
        "/out:" + str(APP / "SetupGuide.exe"), "/win32icon:" + str(CACHE / "guide.ico"),
        "/reference:" + str(framework / "System.Xaml.dll"),
        *["/reference:" + str(framework / "WPF" / (name + ".dll")) for name in refs],
        "/resource:SetupGuide.xaml,SetupGuide.xaml", "SetupGuide.cs")


def bundle():
    manifest = {
        "name": "com.media_grabber.host",
        "description": "MediaGrab companion",
        "path": "MediaGrab.exe",
        "type": "stdio",
        "allowed_origins": ["chrome-extension://fiobiginnlmmgbnijjdimhnocnhmehff/"],
    }
    (APP / "host.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    firefox_host_manifest = build_firefox.build_firefox_host_manifest("MediaGrab.exe")
    (APP / "host-firefox.json").write_text(json.dumps(firefox_host_manifest, indent=2), encoding="utf-8")
    firefox_manifest = build_firefox.stage_firefox_extension(
        HERE.parent / "extension", APP / "extension-firefox")
    xpi_in_app = build_firefox.package_firefox_xpi(
        APP / "extension-firefox", APP / "MediaGrab-firefox.xpi")
    output_dir = HERE / "output"
    output_dir.mkdir(exist_ok=True)
    shutil.copyfile(xpi_in_app, output_dir / f"MediaGrab-firefox-{firefox_manifest['version']}.xpi")
    licenses = APP / "licenses"
    licenses.mkdir(exist_ok=True)
    for path in CACHE.glob("*-LICENSE.txt"):
        shutil.copy(path, licenses)
    shutil.copyfile(Path(sys.base_prefix) / "LICENSE.txt", licenses / "Python.txt")
    shutil.copyfile(next(CACHE.glob("Lib/site-packages/pyinstaller-*.dist-info/licenses/COPYING.txt")),
                    licenses / "PyInstaller.txt")
    shutil.copyfile(HERE.parent / "LICENSE", licenses / "MediaGrab-MIT.txt")
    shutil.copy("SOURCES.md", licenses)
    shutil.copy("tools.json", licenses)
    with zipfile.ZipFile(CACHE / "deno-x86_64-pc-windows-msvc.zip") as z:
        with z.open("deno.exe") as src, (APP / "deno.exe").open("wb") as dst:
            shutil.copyfileobj(src, dst)
    forbidden = {"ffmpeg.exe", "ffprobe.exe", "ffplay.exe"}
    if any(path.name.lower() in forbidden for path in APP.rglob("*")):
        raise RuntimeError("Unexpected FFmpeg binaries in installer payload")
    url, digest = json.loads(Path("tools.json").read_text())[FFMPEG]
    if url != "https://github.com/GyanD/codexffmpeg/releases/download/9.1/" + FFMPEG or not (
            len(digest) == 64 and all(c in "0123456789abcdef" for c in digest)):
        raise ValueError("Unexpected FFmpeg pin")
    (CACHE / "ffmpeg.iss").write_text(
        f'#define ToolsUrl "{url}"\n#define ToolsHash "{digest}"\n', encoding="ascii")
    for tool in ("deno", "yt-dlp"):
        if not (APP / (tool + ".exe")).is_file():
            raise RuntimeError(tool)


if __name__ == "__main__":
    if sys.version_info[:3] != (3, 14, 3) or sys.maxsize <= 2**32:
        sys.exit("Use CPython 3.14.3 x64")
    if not PY.exists():
        run(sys.executable, "-m", "venv", CACHE)
    fetch()
    if not ISCC.exists():
        run(CACHE / "innosetup-6.7.4.exe", "/CURRENTUSER", "/VERYSILENT",
            "/SUPPRESSMSGBOXES", "/NORESTART", "/NOICONS", "/TASKS=")
    if hashlib.sha256(ISCC.read_bytes()).hexdigest() != "f02fa0e5f237b47d7ed1edae9b991866ec94fe02af61eb6a73e94f92fe8e0604":
        sys.exit("Expected Inno Setup 6.7.4")
    run(PY, "-m", "pip", "install", "--disable-pip-version-check", "-r", "requirements.txt")
    freeze()
    build_guide()
    bundle()
    run(ISCC, "/Q", "setup.iss")
