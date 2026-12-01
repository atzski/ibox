## iBox on Steam Deck (beta)

iBox also runs on Steam Deck and 64-bit Linux, released alongside the Windows version: the same library, designed for Game Mode and the controller. This version is in beta: tell us what works and what doesn't.

- **Game Mode**: a single full-screen window, the Deck's controls, an interface at its size. Settings › System › **Add iBox to Steam** puts iBox in your Steam library, with its artwork.
- **Your games**: Steam, Epic, GOG and Amazon games installed with Heroic, and Lutris games (classic or Flatpak install), each launched by its own launcher.
- **iBox Platforms**: every emulator installs in one click, just like on Windows. As an AppImage or official archive (PPSSPP, DuckStation, PCSX2, Cemu, Azahar, Eden, Lichii, Fritchii, mGBA, RMG, RPCS3, xemu, Vita3K, Flycast, Mesen, Xenia Canary), or from Flathub, the Deck's store (Dolphin, RetroArch and its cores, melonDS, shadPS4, SameBoy, Stella, MAME). Emulators already installed with Discover or EmuDeck are found.
- **SmartConfig**: per-game settings find each emulator's Linux configuration, Flatpak included.
- **From my PC**: the PC card in the Consoles tab lets you play the games of your Windows PC running iBox on the Deck, over your home network: pair once with a code, the game runs on the PC and its picture comes to the Deck.
- **Remote Play**: join a friend's game running on a Windows iBox PC (version 0.1.106 or newer), with the Deck's controller, its trackpads as a mouse, and the keyboard. The picture is decoded by the Deck itself (VA-API), with a software fallback. Settings › Remote Play shows whether this Deck can decode the picture.
- **Rendering and battery**: the 3D shelf keeps its rendering, with a Steam Deck profile (60 frames per second) and a Battery saver profile (30) chosen automatically depending on power (Settings › Appearance › 3D rendering). Everything resumes immediately after sleep. Settings › System › Diagnostics shows performance.
- **No Windows desktop**: no notification area and no launch with Windows; notifications appear inside iBox.
- **Licenses**: video decoding uses FFmpeg under the LGPL, with no GPL component. Texts, sources and a note on H.264 patents: `/usr/share/licenses/ibox` in the AppImage.

### Install

1. In Desktop Mode, download **iBox_VERSION_amd64.AppImage** below and put it in a folder (for example `Applications`).
2. Right-click › Properties › Permissions: check **Is executable**, then open iBox.
3. Quit Steam, then Settings › System › **Add iBox to Steam**. In Game Mode, iBox is waiting in your library.

Later updates arrive on their own, just like on Windows.

### Still Windows-only

Hosting a Remote Play game or sharing a PC with From my PC (the Deck joins, it does not share), the in-game overlay, and stores without a Linux version: EA, Ubisoft, Xbox, Battle.net, Rockstar, Riot.
