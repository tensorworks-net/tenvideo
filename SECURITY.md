# Security

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use the repository's private vulnerability reporting ("Report a vulnerability" under the Security tab) so it can be fixed before it is disclosed. You should hear back within a week.

Only the latest release is supported with fixes.

## What to keep in mind when using Tenvideo

- **A composition is a program.** `tenvideo render file.ts` imports and runs that file with your permissions, like `node file.ts`. Do not render compositions from sources you do not trust.
- **Media files are parsed by FFmpeg and Skia.** Rendering untrusted video, image, font or Lottie files exposes those parsers to them. Keep FFmpeg up to date, and sandbox the render if the inputs are not yours.
- **`@tensorworks-net/tenvideo-browser` drives a real Chromium.** It loads the URLs your scene gives it and runs their scripts. It launches Chromium with site isolation turned off so that cross-origin frames can be recorded, which is appropriate for recording your own application and not for browsing arbitrary sites.
- **The cache folder** (`.tenvideo/`) holds every frame of every recording, including anything that was on screen. Treat it like the recordings themselves and keep it out of version control.
