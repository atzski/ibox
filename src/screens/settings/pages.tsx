import { InetboxPanel } from "@/components/social/InetboxPanel";
import { ManualSettings } from "@/components/manual/ManualSettings";
import { SmartConfigSettings } from "@/components/smartconfig/SmartConfigSettings";
import { BatteryPage, BluetoothPage, DevicePage, DeviceScreenPage, LauncherPage, WifiPage } from "./ConsolePage";
import { ControlsPage } from "./ControlsPage";
import { BackgroundsPage, CoversPage, ScreenPage, ThemePage } from "./DisplayPage";
import { HomePage } from "./HomePage";
import { ConsolesPage, ImagesPage, LibraryPage, SourcesPage } from "./LibraryPage";
import { PluginsPage } from "./PluginsPage";
import { ProfilePage } from "./ProfilePage";
import { RemotePlayPage } from "./RemotePlayPage";
import { ServicesPage } from "./ServicesPage";
import { SoundPage } from "./SoundPage";
import { HelpPage, InGamePage, LanguagePage, NotificationsPage, StartupPage, StoragePage } from "./SystemPage";
import { Group, Row, Toggle } from "./ui";
import type { SettingsCategoryId } from "./categories";

/** Contenu de chaque page des Paramètres (niveau 3). */
export function CategoryPage({ id }: { id: SettingsCategoryId }) {
  switch (id) {
    case "profile": return <ProfilePage />;
    case "inetbox": return <Group><InetboxPanel /></Group>;
    case "services": return <ServicesPage />;
    case "notifications": return <NotificationsPage />;
    case "theme": return <ThemePage />;
    case "backgrounds": return <BackgroundsPage />;
    case "home": return <HomePage />;
    case "covers": return <CoversPage />;
    case "screen": return <ScreenPage />;
    case "sound": return <SoundPage />;
    case "sources": return <SourcesPage />;
    case "library": return <LibraryPage />;
    case "consoles": return <ConsolesPage />;
    case "smartconfig": return <SmartConfigSettings ui={{ Group, Row, Toggle }} />;
    case "images": return <ImagesPage />;
    case "manuals": return <ManualSettings ui={{ Group, Row, Toggle }} />;
    case "wifi": return <WifiPage />;
    case "bluetooth": return <BluetoothPage />;
    case "deviceScreen": return <DeviceScreenPage />;
    case "battery": return <BatteryPage />;
    case "launcher": return <LauncherPage />;
    case "device": return <DevicePage />;
    case "controls": return <ControlsPage />;
    case "ingame": return <InGamePage />;
    case "remoteplay": return <RemotePlayPage />;
    case "plugins": return <PluginsPage />;
    case "language": return <LanguagePage />;
    case "startup": return <StartupPage />;
    case "storage": return <StoragePage />;
    case "help": return <HelpPage />;
  }
}
