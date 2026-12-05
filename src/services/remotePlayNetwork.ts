/**
 * Remote Play : expliquer un échec de connexion directe et lever le blocage le plus courant
 * (règle de blocage du pare-feu Windows sur iBox) sans que le joueur ouvre un seul réglage.
 */
import { isTauri } from "@/services/native";
import type { GuestDiagnosis } from "@/services/nativeGuest";

/** Règles du pare-feu Windows qui visent iBox (`remote_play::firewall`). */
export interface FirewallStatus {
  /** Lecture possible (Windows). */
  checked: boolean;
  /** Règles actives qui bloquent iBox : elles l'emportent sur toute autorisation. */
  blocked: number;
  allowed: number;
}

const NONE: FirewallStatus = { checked: false, blocked: 0, allowed: 0 };

async function invoke<T>(cmd: string): Promise<T> {
  const core = await import("@tauri-apps/api/core");
  return core.invoke<T>(cmd);
}

export function firewallStatus(): Promise<FirewallStatus> {
  if (!isTauri()) return Promise.resolve(NONE);
  return invoke<FirewallStatus>("remote_play_firewall_status").catch(() => NONE);
}

/** Une invite de Windows : retire les blocages visant iBox et l'autorise en entrée. */
export function allowInFirewall(): Promise<FirewallStatus> {
  return invoke<FirewallStatus>("remote_play_firewall_allow");
}

export const MSG_FIREWALL_HERE =
  "Connexion impossible : le pare-feu Windows de ce PC bloque iBox. Autorisez iBox (une confirmation de Windows), puis relancez la session.";
export const MSG_NO_STUN =
  "Connexion impossible : aucun serveur STUN n'a répondu, l'UDP sortant semble bloqué sur ce réseau. iBox n'utilise aucun relais (TURN) : autorisez iBox dans le pare-feu ou essayez un autre réseau.";
export const MSG_SYMMETRIC =
  "Connexion impossible : le routeur de ce PC change d'adresse publique selon le destinataire (NAT symétrique). Sans relais (TURN), qu'iBox n'utilise pas, la connexion directe échoue souvent. Essayez un autre réseau (partage de connexion d'un téléphone).";
export const MSG_NOTHING_FROM_FRIEND =
  "Connexion impossible : rien n'est arrivé du PC de votre ami. Son pare-feu ou son routeur bloque probablement la connexion directe (iBox n'utilise aucun relais). Il peut autoriser iBox dans le pare-feu Windows, ou essayer un autre réseau.";
export const MSG_NOTHING_FROM_PC =
  "Connexion impossible : rien n'est arrivé de l'autre PC. Son pare-feu bloque probablement iBox : autorisez iBox dans le pare-feu Windows de ce PC-là.";
export const MSG_PEER_ANSWERS =
  "Connexion impossible : le PC de votre ami répond, mais la connexion directe n'aboutit pas (pare-feu ou routeur, de son côté ou du vôtre). iBox n'utilise aucun relais : vérifiez le pare-feu Windows des deux côtés, ou essayez un autre réseau.";
export const MSG_GENERIC =
  "Connexion impossible : un pare-feu ou le routeur de l'un de vous bloque la connexion directe (iBox n'utilise aucun relais). Autorisez iBox dans le pare-feu Windows des deux côtés, ou essayez un autre réseau.";

/**
 * Message d'échec le plus précis possible, du plus sûr au plus vague : blocage du pare-feu sur
 * ce PC, UDP sortant bloqué, NAT symétrique sans IPv6 commune, rien reçu de l'autre PC, l'autre
 * PC répond sans que le lien aboutisse.
 */
export function explainFailure(diag: GuestDiagnosis | null, firewall: FirewallStatus, mypc = false): string {
  if (firewall.blocked > 0) return MSG_FIREWALL_HERE;
  const net = diag?.network;
  if (net) {
    const v6Common = net.ipv6 && net.hostIpv6 && net.natV6 !== "noResponse";
    const noStun = (net.natV4 === "noResponse" || net.natV4 === null) && (net.natV6 === "noResponse" || net.natV6 === null);
    // sur le réseau local, pas de STUN demandé : ni l'un ni l'autre ne s'applique
    if (net.natV4 !== null || net.natV6 !== null) {
      if (noStun) return MSG_NO_STUN;
      if (net.natV4 === "symmetric" && !v6Common) return MSG_SYMMETRIC;
    }
  }
  if (diag?.peerPackets === 0) return mypc ? MSG_NOTHING_FROM_PC : MSG_NOTHING_FROM_FRIEND;
  if (diag && diag.peerPackets !== null && !mypc) return MSG_PEER_ANSWERS;
  return MSG_GENERIC;
}
