// Onglet « Salons » d'iBox Community contre un iNetbox local (développement seulement, voir
// vite.config.mjs). La page crée quelques joueurs et leurs salons (public, privé, complet), puis
// montre le vrai écran Community au nom d'un joueur de plus, « Vous ».
import "@fontsource-variable/nunito";
import "@fontsource-variable/fredoka";
import "@/styles/global.css";
import { createRoot } from "react-dom/client";
import type { Game } from "@/domain/types";
import { CommunityBody } from "@/screens/CommunityScreen";
import { useInetbox } from "@/services/inetbox";
import { useLauncher } from "@/services/launcher";
import { useLibrary } from "@/services/library";
import hostManifest from "../../docs/online-multiplayer/fixtures/manifest-host.json";
import ticketBody from "../../docs/online-multiplayer/fixtures/ticket-body.json";
import { NetplayLayer } from "@/components/netplay/NetplayLayer";
import { attachNetplay } from "@/services/netplay";
import { api, setGames, setManifest, setMe, useToken } from "./backend";

const dark = new URLSearchParams(location.search).get("theme") === "dark";
document.documentElement.dataset.theme = dark ? "dark" : "light";
document.documentElement.dataset.motion = "full";
// l'onglet Salons n'existe que dans l'application : la page tient lieu de natif
(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};

const suffix = Math.random().toString(36).slice(2, 7);
const password = "local-dev-password-42!";
type Who = { token: string; user: { id: string; displayName: string; friendCode: string; username: string } };
/** Comptes de la page gardés dans le navigateur : iNetbox limite les inscriptions à 10 par minute. */
const KEPT = "ibox-salons-dev-accounts";
const kept: Record<string, Who> = JSON.parse(localStorage.getItem(KEPT) ?? "{}");
async function register(name: string, display: string): Promise<Who> {
  const known = kept[name];
  if (known && (await fetch("/v1/me", { headers: { authorization: `Bearer ${known.token}` } })).ok) return known;
  const res = await fetch("/v1/auth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: `${name}${suffix}`, displayName: display, password }) });
  if (!res.ok) throw new Error(`inscription : ${res.status} ${await res.text()}`);
  kept[name] = await res.json();
  localStorage.setItem(KEPT, JSON.stringify(kept));
  return kept[name];
}
const open = (who: Who, game: { platformId: string; title: string }, maxPlayers: number, extra: object) =>
  api("POST", "/v1/netplay/lobbies", { game, maxPlayers, manifest: hostManifest, ...extra }, who.token);
const join = (who: Who, id: string, pass?: string) => api("POST", `/v1/netplay/lobbies/${id}/join`, { manifest: null, ...(pass ? { password: pass } : {}) }, who.token);

async function seed() {
  const [lea, tom, sam, noa, me] = [await register("lea", "Léa"), await register("tom", "Tom"), await register("sam", "Sam"), await register("noa", "Noa"), await register("moi", "Vous")];
  const eli = await register("eli", "Eli");
  const zoe = await register("zoe", "Zoé");
  const bomber = await open(lea, { platformId: "snes", title: "Super Bomberman" }, 4, { visibility: "public", name: "Soirée Bomberman" });
  await join(sam, bomber.id);
  const say = (who: Who, id: string, message: object) => api("POST", `/v1/netplay/lobbies/${id}/chat`, message, who.token);
  await say(lea, bomber.id, { text: "Salut ! On attend encore un ou deux joueurs." });
  await say(sam, bomber.id, { quick: "ready" });
  await say(sam, bomber.id, { text: "Je prends le bomber noir" });
  await open(tom, { platformId: "gb", title: "Tetris" }, 2, { visibility: "private", password: "tetris" });
  await open(sam, { platformId: "megadrive", title: "Sonic the Hedgehog 2" }, 2, { visibility: "public", cover: "https://raw.githubusercontent.com/libretro-thumbnails/Sega_-_Mega_Drive_-_Genesis/master/Named_Boxarts/Sonic%20The%20Hedgehog%202%20(World).png" });
  const contra = await open(noa, { platformId: "nes", title: "Contra" }, 2, { visibility: "public", name: "Coop du soir" });
  await join(lea, contra.id);
  const signed = { deviceId: "7c6b5a49-3827-4615-a4b3-c2d1e0f9a8b7", body: JSON.stringify({ ...ticketBody, direct: [] }), signature: "A".repeat(86) };
  await api("POST", `/v1/netplay/lobbies/${contra.id}/start`, { ticket: signed }, noa.token);
  // salons entre amis : jamais listés
  await open(eli, { platformId: "snes", title: "Super Mario Kart" }, 2, {});
  // mot de passe « mario »
  await open(zoe, { platformId: "snes", title: "Super Mario World" }, 2, { visibility: "private", password: "mario", name: "Entre voisins" });
  await friendsInGame(me, eli, lea);
  return me;
}

/**
 * « Demander à rejoindre » : Eli (salon entre amis) et Léa (salon public) sont amis de « Vous », en ligne,
 * jeu partagé. Eli accepte les demandes, Léa les refuse (relève toutes les 2 s) ; hôtes et présences
 * gardés en vie tant que la page est ouverte.
 */
async function friendsInGame(me: Who, eli: Who, lea: Who) {
  for (const host of [eli, lea]) {
    await api("POST", "/v1/friend-requests", { friendCode: host.user.friendCode }, me.token).catch(() => null);
    await api("POST", `/v1/friend-requests/${me.user.id}/accept`, undefined, host.token).catch(() => null);
    await api("PATCH", "/v1/me", { shareOnline: true, shareGame: true }, host.token);
  }
  const lobbyOf = async (who: Who) => (await api("GET", "/v1/netplay/friends", undefined, me.token)).items.find((l: { hostId: string }) => l.hostId === who.user.id)?.lobbyId as string | undefined;
  const alive = async () => {
    for (const host of [eli, lea]) await api("PUT", "/v1/presence", { status: "online" }, host.token).catch(() => null);
  };
  await alive();
  const lobbies = new Map<Who, string | undefined>([[eli, await lobbyOf(eli)], [lea, await lobbyOf(lea)]]);
  window.setInterval(() => {
    void alive();
    for (const [host, id] of lobbies) if (id) void api("GET", `/v1/netplay/lobbies/${id}`, undefined, host.token).catch(() => null);
  }, 30_000);
  window.setInterval(async () => {
    for (const host of [eli, lea]) {
      const { incoming } = await api("GET", "/v1/netplay/requests", undefined, host.token).catch(() => ({ incoming: [] }));
      for (const q of incoming as { id: string }[]) {
        if (host === eli) await api("POST", `/v1/netplay/requests/${q.id}/accept`, undefined, host.token).catch(() => null);
        else await api("DELETE", `/v1/netplay/requests/${q.id}`, undefined, host.token).catch(() => null);
      }
    }
  }, 3000);
}

const game = (id: number, title: string, platformId: string, extra: Partial<Game> = {}) => ({ id: `lib-${id}`, dbId: id, title, platformId, ...extra }) as Game;

seed().then((me) => {
  useToken(me.token);
  setMe(me.user.id);
  useInetbox.setState({ user: { ...me.user, privacy: { shareOnline: true, shareGame: true, shareLibrary: true, publicProfile: false } } as never, status: "online" } as never);
  useLauncher.setState({ emulators: [{ id: 1, profileId: "retroarch", name: "RetroArch" }, { id: 2, profileId: "mgba", name: "mGBA" }] as never, platformMap: { snes: 1, nes: 1, megadrive: 1, gb: 2 } });
  const realGames = [game(1, "Super Bomberman", "snes"), game(2, "Tetris", "gb"), game(3, "Contra", "nes"), game(4, "Super Mario World", "snes"), game(5, "Street Fighter II Turbo", "snes"), game(6, "Micro Machines", "megadrive")];
  useLibrary.setState({ realGames });
  setGames(realGames);
  setManifest(hostManifest);
  attachNetplay();
  createRoot(document.getElementById("root")!).render(<div className="h-full overflow-y-auto pt-6"><CommunityBody /><NetplayLayer /></div>);
}, (e) => {
  document.getElementById("root")!.textContent = `iNetbox local injoignable (${e}). Lancez « npm run dev » dans services/inetbox.`;
});
