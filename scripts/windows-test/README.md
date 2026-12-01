# Windows app test

`.github/workflows/windows-test.yml` builds the installer on x64 and Arm Windows, then runs `run.mjs`, which uses the
app like a person would. Start it by hand from the Actions page. To test a published installer instead of the one it
builds, enter that release's name, such as `v0.1.0`. It checks:

1. **Install:** goes through every installer page, lets the last page open the app, then checks the files, shortcuts
   and `.veproj` file type. It also checks that the window fits a 1280×720 screen.
2. **Windows features:** Menu button, About, keyboard shortcuts, file windows, "Show in folder" and the unsaved-changes
   message.
3. **Media:** every conversion, encode preset and export format, two-pass encoding, playback, and a frame-by-frame
   check that an exported video has no watermark. Folder and file names include spaces, accents, `'`, `&`, `#` and `%`.
4. **Projects:** opens projects through Windows, as a double-click does. The second must use the same window. Also
   exports a project package and unpacks it.
5. **Uninstall:** checks that the app, shortcuts and file type are removed, and that projects and videos are kept.

`native.ps1` does the parts outside the app: real clicks, key presses, file windows and desktop screenshots. It refuses
clicks and keys that would go to another program, and `run.mjs` then focuses the app's window and tries again. GitHub's
Arm machines start with Windows' privacy settings screen over the desktop, so its `first-use` action closes that screen
without choosing anything.

Each run uploads a report, screenshots and SHA-256 sums of the installed files, but **never the installers**. Unless
you enter a release name, it tests an installer built on GitHub's computers, not the exact file in a release.

It can't judge how the app looks or sounds, and GitHub's computers have no graphics card for hardware encoding, so
also test by hand before a release.

To run only the steps inside the app on a Mac, build it first. `CFFIXED_USER_HOME` keeps the test's settings and
videos out of your own folders:

```bash
npm run build
```

```bash
CFFIXED_USER_HOME="$(mktemp -d)" APP_ARGS=. APP_BIN=node_modules/electron/dist/Electron.app/Contents/MacOS/Electron node scripts/windows-test/run.mjs - release/test-results
```
