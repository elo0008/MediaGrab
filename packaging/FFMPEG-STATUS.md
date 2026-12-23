# FFmpeg 9.1 essentials source review

**Blocked for public redistribution. Keep the release in draft.**

The draft source bundle contains upstream source archives, embedded license
notices, a SHA-256 inventory, the distributor's original README, the GPL text
and the FFmpeg build configuration. The binary distribution comes from
https://github.com/GyanD/codexffmpeg/releases/tag/9.1. FFmpeg uses commit
74e4393595. The encoder identifies x264 as core 165 r3223 0480cb0. The
embedded x265 version is 4.3+107-0aa41217.

The versioned upstream archives are inputs for review. A source tag alone
does not identify downstream patches, packaging revisions or static
dependencies. The following items are still unresolved.

* Obtain the exact Gyan build scripts, patches, toolchain recipe, downstream
  package revisions and full linked-library manifest for this binary.
* Verify corresponding source and license notices for the unversioned
  libraries in the distributor README, including bzip2, GMP, GnuTLS,
  iconv, fontconfig, libxml2, XZ/liblzma and zlib, plus transitive libraries.
* Reconcile platform and hardware interfaces (Windows SDK, Media Foundation,
  Direct3D, DXVA, CUDA/LLVM, Intel Media SDK and NVIDIA headers) with the
  actual build. Identify which are system interfaces or headers and which
  need separate notices or source.
* Validate the source bundle against the actual build before distribution.
  If the supplier cannot provide the missing pieces, use a documented
  reproducible build with corresponding dependency sources and retest.

The manifest in the source bundle identifies the specific archives collected.
No claim of complete corresponding source is made.
