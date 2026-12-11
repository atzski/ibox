import type { Notice } from "./notifications";
import type { ToastPayload } from "./social";

/**
 * Nouvelle montrée par la fenêtre en bas à droite (`toast.rs` : amis, invitations, messages,
 * clips, Community) → entrée du centre de notifications, pour la rouvrir ou l'effacer plus tard.
 * `null` : rien à garder, la nouvelle y est déjà (mise à jour : `updater.ts` ; ami qui lance un jeu
 * et invitation classique : `inetbox.ts`, qui les annonce lui-même). Une
 * entrée par ami et par genre, ou par invitation : la suivante remplace la précédente.
 */
export function noticeFromToast(p: ToastPayload & { fromCenter?: boolean }): Omit<Notice, "id" | "at" | "read"> | null {
  if (p.fromCenter || p.kind === "update" || p.kind === "game") return null;
  if (p.kind === "invite" && !p.netplay && !p.remotePlay) return null;
  const name = p.name || "iBox";
  const base = { title: name, toast: p, category: "friends" as const, tone: "info" as const };
  switch (p.kind) {
    case "request":
      return { ...base, icon: "friends", body: "vous a ajouté en ami.", key: `friend:${p.friendId}:request` };
    case "message":
      return { ...base, icon: "chat", body: p.body ? `« ${p.body} »` : undefined, key: `friend:${p.friendId}:message` };
    case "invite": {
      const body = p.netplay && p.joinRequest ? `demande à rejoindre ${p.gameTitle ?? "votre partie"}.`
        : p.netplay ? `vous invite à jouer à ${p.gameTitle ?? "un jeu"} en ligne.`
        : p.mode === "play" ? "vous invite à jouer sur son PC." : "vous invite à regarder son écran.";
      return { ...base, icon: p.remotePlay ? "remote" : "play", body, key: `invite:${p.inviteId ?? p.requestId ?? `${p.friendId}:${p.gameTitle ?? ""}`}` };
    }
    case "clip":
      return { ...base, category: "system", icon: "video", tone: "ok", body: p.body };
    case "notice":
      return {
        ...base, toast: undefined, category: p.link?.kind === "community" ? "friends" : "system",
        icon: p.icon ?? "sparkle", tone: p.tone ?? "info", body: p.body, link: p.link ?? undefined, image: p.image ?? undefined,
      };
    default:
      return null;
  }
}
