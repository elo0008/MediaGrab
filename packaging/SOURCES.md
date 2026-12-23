# Bundled software

The MIT license covers MediaGrab’s own code only. Inter is distributed
separately under the SIL Open Font License in extension/Inter-LICENSE.txt.
The following third-party components retain their own licenses.

Exact download URLs and SHA-256 values are in tools.json. The Windows x64
build includes these components and the accompanying license files.

* Python 3.14.3 (PSF and notices in Python.txt) https://github.com/python/cpython/tree/v3.14.3
* PyInstaller 6.22.3 bootloader (GPL with exception) https://github.com/pyinstaller/pyinstaller/tree/v6.22.3
* yt-dlp 2026.12.12 (Unlicense) https://github.com/yt-dlp/yt-dlp/tree/2026.12.12
  and EJS 0.9.0 https://github.com/yt-dlp/ejs/tree/0.9.0
  The original zipapp is loaded by MediaGrab's guarded yt-dlp.exe.
* Deno 2.9.10 (MIT) https://github.com/denoland/deno/tree/v2.9.10
* FFmpeg and FFprobe 9.1 (GPL v3), unmodified Gyan Windows essentials
  binaries https://github.com/GyanD/codexffmpeg/releases/tag/9.1
  Source https://github.com/FFmpeg/FFmpeg/tree/74e4393595
  Source archive https://github.com/FFmpeg/FFmpeg/archive/74e4393595.tar.gz
  See ffmpeg-README.txt for build configuration and libraries and ffmpeg-LICENSE.
* Inno Setup 6.7.4 https://github.com/jrsoftware/issrc/tree/is-6_7_4

Before public distribution, provide corresponding source for the GPL build
including its linked libraries and build scripts alongside the binaries.
