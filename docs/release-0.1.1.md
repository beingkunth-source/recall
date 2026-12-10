# Recall 0.1.1 release verification

All outputs are unsigned and were built locally. The original working tree was on main with 37 modified tracked paths and additional untracked work. Source changes were made in place. Builds used disposable staging directories to avoid mixing native runtimes or overwriting previous releases.

| Artifact | Bytes | SHA-256 |
| --- | ---: | --- |
| Recall-Setup-0.1.1-x64.exe | 159926763 | e99ff94090f81374e4e16e9e04adf0b6244e7141584e88aee987a3f831e40f60 |
| recall_0.1.1_amd64.deb | 138001492 | 994ffd79cd5378ccf0b784618e0c994d5462800661eec364fc7a8aa2c351dda7 |
| Recall-0.1.1.AppImage | 191372686 | 2321dffccf7820540ca59e873cdd700978a9cd69c54785cb1a37f3da636a0d96 |

## Baseline and cleanup

The renderer passed TypeScript checking before changes. The checkout contained Windows node modules, a Windows virtual environment and old Windows artifacts. There was no packaged Linux baseline. The old 0.1.0 Windows setup was 214751361 bytes. Its unpacked desktop application archive was 27893052 bytes. The new archive is 447663 bytes. The Windows setup size comparison includes changes to the backend distribution as well as renderer packaging.

The release scripts use one electron-builder configuration. They omit the redundant flat copy of the frozen backend. React and the other libraries compiled into Vite’s renderer are build dependencies. Both shipped desktop archives contain compiled main, preload and renderer files, the logo and the package manifest. Their external resources contained no project .env, settings.json or recall.db. Two identical logo copies, unused direct dependencies aiofiles and Alembic, and the competing YAML packager configuration were removed. The PDF extraction utility, developer test scripts, Docker development configuration and user-edited Electron modules remain. The full-document PDF utility still has a direct caller in the repository test suite. Only the indexing paths are restricted to the first page.

## Ubuntu checks

The .deb installed in an Ubuntu 22.04 x64 desktop-runtime container. The application ran as a standard user on Xvfb with the Chromium sandbox enabled. The container had no external network during the application checks. A separate controller typed a query in the packaged renderer and checked for the matching document in the visible results. The test passed after reinstalling the package over the populated profile. A same-version reinstall was tested because there was no older Linux installer in the checkout.

The desktop app launched its own backend. Indexing a text fixture, searching across restart, backend exit and original SHA-256 checks passed. A legacy-profile fixture in ~/Recall opened successfully, a watcher update retained its virtual name, and uninstall preserved the test documents and database. Frozen-backend tests also found an OCR token in a read-only image and a PDF token on page one. The token unique to page two returned zero results. The source PDF and direct API tests passed with a temporary database after correcting the Linux OCR test font.

The final AppImage passed launch, index, restart, search, original hash and backend exit checks in a separate offline Ubuntu runtime. The test used APPIMAGE_EXTRACT_AND_RUN=1 because the host has no FUSE device. Debian and a normal FUSE-mounted desktop launch are unverified.

| Package | Fresh profile to GUI and healthy API | Restart | Summed app and backend RSS after first search |
| --- | ---: | ---: | ---: |
| Ubuntu .deb | 1.58 s | 1.07 s | 802 MiB |
| AppImage extraction mode | 3.16 s | 2.61 s | 797 MiB |

These are single-run startup samples with a half-second polling interval. RSS sums include shared pages. The idle sample was taken three seconds after a successful search. No comparable pre-change startup or idle-memory measurement is available.

## Windows checks

The Windows package includes Electron x64, CPython 3.12.10 for Windows, Windows dependency wheels and Tesseract. Wine exercised the 0.1.0 to 0.1.1 NSIS installer path, Start Menu shortcut creation and silent uninstall in a disposable prefix. A synthetic per-user marker and original document survived. Native Windows desktop launch, search persistence, upgrade of a real Windows database and uninstall remain unverified. The Windows CI job includes an installer smoke test. No source branch or release was published.

## Follow-up verification on the current checkout

All three saved installer hashes still match the table above. An isolated offline npm install from the lockfile, TypeScript, Vite and electron-builder's Linux directory target succeeded. The rebuilt app.asar matched the payload in all three installers byte for byte (SHA-256 1cf15d45e17e044ce684ed939748ce3321dac75219bde9164ed3d78bdff0c4f9). All 51 backend and core Python source files including the entry point matched the Windows installer. The directory build reused the Debian package's native runtime and sidecar. Rebuilding the outer installers requires native packaging tools. The AppImage tool download and loopback sockets were blocked in this sandbox.

The standalone PDF test and direct API test passed with a disposable database and bundled OCR. The direct test used periodic event-loop wakeups because the sandbox blocks socket signaling. In a separate check, the Debian package's Python runtime and modules indexed a read-only text fixture and found “laptop warranty” in a second process against the same database. The path and SHA-256 matched. This exercised the search service directly. Clean Windows and Ubuntu desktop tests were not run in this follow-up.

Native build commands from the repository root are `bash scripts/build_linux.sh` and, in Windows PowerShell, `python -m venv .venv` followed by `.\\scripts\\build_windows.ps1 -Embedded`. Build outputs go to apps/windows/release. The updated native tests query “laptop warranty” and check the persisted file ID. The Windows test accepts an optional -PreviousInstaller. Without one it exercises same-version reinstall. The Ubuntu workflow tests the installed .deb and extraction-mode AppImage in loopback-only network namespaces.
