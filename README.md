<div align="center">

![Motion Labs — Your ideas, in motion](docs/banner.svg)

**A creative video workspace, right in your browser.**

Cut footage. Layer sound. Add a title. Make it yours.

[**Open the studio ↗**](https://motionlabzz.netlify.app/) · [Your first edit](#your-first-edit) · [Run locally](#run-locally) · [Inside the project](#inside-the-project)

</div>

---

## Meet your workspace

Motion Labs puts the Source Monitor, Program Monitor, and Timeline on screen together. The Edit, Color, and Audio workspaces resize the desktop panels and bring the relevant controls into view. On a phone or tablet, the studio becomes a compact workspace with a persistent preview, quick editing actions, and **Timeline / Media / Properties** navigation.

| Desktop studio | Mobile workspace |
| :---: | :---: |
| ![Desktop editor with source preview, media library, program monitor, and timeline](docs/editor-desktop.jpg) | <img src="docs/editor-mobile.jpg" alt="Mobile editor with preview, quick editing actions, compact timeline, and bottom navigation" width="250"> |

## Your first edit

1. **Bring in your media.** Choose **Import** in the media library. On compact screens, **Add media** opens the library. On desktop, you can also drop files into the library. Search by filename and switch between list and grid views.
2. **Build your sequence.** Use the **+** beside an asset to add it to the timeline. Desktop users can also drag media onto a track or double-click an asset. Adding a video with audio creates linked video and audio clips. Use **Mark in** and **Mark out** in the Source Monitor to add only the part you need.
3. **Make it yours.** Select a clip, open **Properties**, and adjust its position, size, styling, sound, or transitions. Use **Color** for grading. Set a landscape, portrait, or square aspect ratio beside the preview timecode.
4. **Find your rhythm.** Move and trim clips, split at the playhead, snap to nearby edges, and add markers. On smaller screens, **Add text**, **Split**, and **Delete** sit directly below the preview; scroll the action row if needed.
5. **Save or share.** **File → New project** keeps your current project in this browser and starts a separate project. **File → Open project** lists your saved projects and their storage use. It can also import a portable `.motionlabs` backup. **File → Save project** downloads a backup with the timeline, markers, framing, and full media library.

> Your media library and editing state are stored locally in IndexedDB. **File → New project** starts a fresh timeline using the same media library. Download a project file to back up or move your work.

### Media compatibility

Import checks the media inside the file, including whether the browser can decode it for editing and export. The browser suite covers H.264/AAC in MP4, MOV, and MKV, VP8 and VP9 with Opus in WebM, WAV, PCM AIFF, MP3, AAC, M4A, FLAC, Ogg/Opus, PNG, JPEG, BMP, GIF as a still, SVG, and WebP. Support depends on the codec inside the container and the browser. When possible, Motion Labs prepares an editable MP4 or WAV copy locally.

Select an image or video to crop individual edges or use **Center crop to ratio** in Properties. **Media zoom** changes the clip. **Waveform scale** in the Timeline changes only the displayed amplitude.

### Source edits and captions

Choose the destination video and audio tracks in the Source Monitor. **Insert** shifts later unlocked clips to make room, and **Overwrite** replaces just the destination range. Use **F** to find the source frame under the playhead. Mark sequence In and Out points in the Program Monitor, then use **Lift** to leave a gap or **Extract** to close it.

Open **Captions** next to the Project tab to import an SRT or add a caption at the playhead. Select a caption to edit its text in Properties. Captions move and trim on their own timeline tracks. Export an SRT for the selected caption track or enable burn-in in the video export dialog.

## Editing commands

Drag the desktop panel dividers to resize the workspace, or focus a divider and use the arrow keys. **Window → Reset workspace** restores the Edit layout. Use **Shift+1** through **Shift+7** to focus Project, Source, Timeline, Program, Properties, Mixer, or Effects.

The desktop menu bar exposes **File, Edit, Clip, Sequence, Markers, Graphics, View, Window, and Help**. On smaller screens, open **•••** and choose a command group. Commands are disabled when their selection requirements are not met.

- **Edit:** cut, copy, paste, paste insert, select all, and deselect all. Copying a linked clip includes its group and preserves timing between clips. Paste inserts at the current playhead; paste insert opens space across unlocked tracks and splits clips that cross that point.
- **Clip:** rename, duplicate, delete, ripple delete, split, group/ungroup, and access speed/duration controls. Ripple delete closes the removed intervals on affected tracks; it is disabled if surviving clips overlap those intervals. Locked tracks and groups with locked members are protected.
- **Sequence and Markers:** add video/audio tracks, delete a selected clip’s track, toggle snapping, close gaps, add markers, navigate between them, or clear markers.
- **Graphics, View, and Window:** add text/shapes/adjustment layers, fit the sequence in the timeline, open panels, and reset the workspace. Source, Effects, and Audio Mixer can also open in a dialog on compact screens.

**S** toggles snapping. **C** selects the click-to-cut razor; **Ctrl/⌘+K** splits at the playhead. **M** adds a marker, **Shift+M** goes to the next, and **Alt+Shift+M** goes to the previous. Menu actions and keyboard shortcuts use the same editing handlers.

These are Premiere-style workflows implemented in this browser editor; they do not provide complete Premiere Pro feature parity.

## Room to create

| In the studio | What you can do |
| --- | --- |
| **Timeline** | Edit across video and audio tracks, select multiple clips, trim and split, close gaps, use ripple editing, and place markers. |
| **Preview** | Play and scrub your sequence, choose an aspect ratio, move and resize items on the canvas, and toggle safe margins or center guides. |
| **Media library** | Import footage, images, and audio; search filenames; preview thumbnails; adjust thumbnail sizes; and add clips with a visible button. |
| **Sound** | See real waveforms, work with linked video/audio clips, separate audio, and use desktop audio meters. |
| **Titles & layers** | Add text, shapes, adjustment layers, and transitions. Customize selected elements in Properties. |
| **Capture** | Record a camera, microphone, or screen, or capture a photo when your browser and device support it. |
| **Export** | Choose resolution presets from 720p to 4K, set a frame rate, and export video or audio using supported browser formats. |
| **Your workspace** | Resize desktop panels, use a compact layout below 960px, and switch between dark and light themes. |

**Need a shortcut?** Open **Edit → Keyboard shortcuts** on desktop or **••• → Keyboard shortcuts** on mobile. Undo and redo are also available from those menus.

## Run locally

Use a current Node.js LTS release and npm.

```bash
git clone https://github.com/RonitGandotra05/motion-labs.git
cd motion-labs
npm ci
npm run dev
```

Open the local URL printed by Vite (port `3000` by default).

```bash
npm test            # Editing and undo regression checks (Node 22.6+)
npm run typecheck   # Check TypeScript
npm run test:editor # Chromium editor and project recovery checks
npm run test:media  # Chromium import, export, and long-source checks
npm run test:webkit # WebKit media storage and reload checks
npm run test:formats # Mixed-format imports, crop, zoom, waveforms, and export
npm run test:projects # IndexedDB migration, project history, backup, and deletion
npm run build       # Create the production app in dist/
npm run preview     # Preview the production build
```

Browser suites require FFmpeg and FFprobe on PATH and the corresponding Playwright browsers. Set `TEST_LONG_EXPORT=1` for a full 13-minute 720p encode.

Video export starts at 4K and matches sampled footage cadence by default. The YouTube preset uses SDR MP4 with a resolution- and frame-rate-specific bitrate. The Instagram Reels preset exports 1080 × 1920 at 30 FPS by default, offers 1440 × 2560, and fits wider sequences inside the vertical frame. The dialog shows output dimensions, target bitrates, and whether frame sampling or upscaling is needed.

Local projects retain their existing media files when you switch projects. Archive deletion frees that project's media. Browser storage can be cleared or evicted, so keep downloadable project backups for work you need to retain.

Styles are compiled locally with Tailwind and PostCSS, so the editor does not depend on a runtime styling CDN.

### Deploy

The app builds into static files in `dist/`. The included `netlify.toml` sets **`npm run build`** as the build command and **`dist`** as the publish directory. You can also serve that directory with another static host.

## Inside the project

Built with **React 19**, **TypeScript**, **Vite**, and **Tailwind CSS**, using browser media APIs, canvas rendering, and IndexedDB.

```text
App.tsx                 Editor state, responsive workspace, editing actions
styles.css              Shared palette, panel styles, responsive layout
components/
  panels/               Media, properties, color, source, audio, captions
  preview/              Program monitor and interactive canvas
  timeline/             Tracks, clips, ruler, waveforms, editing controls
  ui/                   Header, transport, tools, dialogs, export settings
utils/                  Project files, storage, history, export pipelines
public/                 Studio icon
docs/                   README artwork and workspace screenshots
```

## A few practical details

- **Format support varies.** An extension being accepted does not guarantee that a browser can decode it. Use media your browser supports; recording and video export depend on its media APIs and codecs.
- **Capture needs permission.** Camera, microphone, and screen recording require browser permission and a secure context such as HTTPS or localhost. Screen capture is usually a desktop workflow.
- **Local work stays in this browser.** Clearing site data removes the local media library and saved editing state. A downloaded project file is your portable backup.
- **Older project files.** Saved HTML overlays still open in the Program Monitor. Remove an overlay, hide its track, or replace it with an image for video export. Saved images work as regular media.

---

<div align="center">

**Less friction. More making.**

[Start your next story in Motion Labs ↗](https://motionlabzz.netlify.app/)

</div>
