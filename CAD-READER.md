# CAD reader and source availability

CutDiff uses facilities provided by **Open CASCADE Technology 7.6.1** for the optional STEP, IGES and BREP reader. The independent reader contains [occt-import-js 0.0.23](https://github.com/kovacsv/occt-import-js/tree/c2148e54b456b571238d35cac037d304053d64b2) by Kovács Viktor and [Open CASCADE Technology](https://github.com/Open-Cascade-SAS/OCCT/tree/d2abb6d844231cb8f29be6894440874a4700e4a5) by Open Cascade SAS. Both libraries are under GNU LGPL 2.1. Open CASCADE includes the [Open CASCADE exception 1.0](https://github.com/Open-Cascade-SAS/OCCT/blob/d2abb6d844231cb8f29be6894440874a4700e4a5/OCCT_LGPL_EXCEPTION.txt). The offline ZIP includes LGPL-2.1.txt. Also see Licenses in the app.

The MIT license covers IWID code. The reader retains its own license. You may modify, replace and debug the reader, including reverse engineering for debugging modifications. There is no warranty.

[Download the corresponding reader source for v1.1.3](https://github.com/iwidofficial-cloud/cutdiff/releases/download/v1.1.3/CutDiff-1.1.3-reader-source.zip). Extract the two source archives. Use the OCCT source as the occt subdirectory of occt-import-js. The upstream README and tools directory include the CMake and Emscripten build steps. The shipped reader uses the unmodified JS and WASM payloads from the pinned npm package, packaged as text for offline loading. To relink with a compatible build, install dependencies with npm ci, replace the JS and WASM under node_modules/occt-import-js/dist, run npm run build and copy only dist/cad-reader.html beside index.html. No change to the CutDiff application is required.

The reader runs in a local web worker. Removing cad-reader.html disables these three format families. Mesh and DXF processing continue to work.
