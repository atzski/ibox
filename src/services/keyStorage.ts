import { useEffect, useState } from "react";
import { isTauri } from "@/services/native";

/**
 * Où iBox range les clés des services (`metadata/keys.rs`), pour que Paramètres dise la vérité :
 * - `windows` : Gestionnaire d'identifiants de Windows ;
 * - `system` : trousseau du système (Secret Service sous Linux, Keystore sous Android) ;
 * - `file` : fichier lisible par ce seul utilisateur, non chiffré (SteamOS, Linux sans trousseau).
 */
export type KeyStorage = "windows" | "system" | "file";

let asked: Promise<KeyStorage> | null = null;

function fetchStorage(): Promise<KeyStorage> {
  if (!isTauri()) return Promise.resolve("windows");
  asked ??= import("@tauri-apps/api/core")
    .then(({ invoke }) => invoke<KeyStorage>("keys_storage"))
    .catch(() => "file" as const);
  return asked;
}

/** Endroit où les clés sont rangées ; `null` le temps de la réponse. */
export function useKeyStorage(): KeyStorage | null {
  const [kind, setKind] = useState<KeyStorage | null>(null);
  useEffect(() => {
    let alive = true;
    void fetchStorage().then((k) => alive && setKind(k));
    return () => {
      alive = false;
    };
  }, []);
  return kind;
}

/** Une clé : où elle est rangée (note sous un champ de clé). */
export function keyNote(kind: KeyStorage | null): string | undefined {
  if (kind === "windows") return "La clé est rangée dans le coffre Windows.";
  if (kind === "system") return "La clé est rangée dans le trousseau du système.";
  if (kind === "file") return "La clé reste sur cet appareil, dans un fichier que vous seul pouvez lire.";
  return undefined;
}

/** Plusieurs clés : où elles sont rangées (assistant de premier démarrage). */
export function keysLead(kind: KeyStorage | null): string {
  if (kind === "system") return "Des clés gratuites et facultatives pour aller plus loin. Elles restent dans le trousseau du système, jamais en clair.";
  if (kind === "file") return "Des clés gratuites et facultatives pour aller plus loin. Elles restent sur cet appareil, dans un fichier que vous seul pouvez lire.";
  return "Des clés gratuites et facultatives pour aller plus loin. Elles restent dans le coffre de Windows, jamais en clair.";
}

/** Mot de passe ScreenScraper : vérifié puis rangé (Paramètres › Manuels). */
export function passwordNote(kind: KeyStorage | null): string {
  if (kind === "system") return "Le mot de passe est vérifié auprès de ScreenScraper puis rangé dans le trousseau du système, jamais en clair.";
  if (kind === "file") return "Le mot de passe est vérifié auprès de ScreenScraper puis gardé sur cet appareil, dans un fichier que vous seul pouvez lire.";
  return "Le mot de passe est vérifié auprès de ScreenScraper puis rangé dans le coffre de Windows, jamais en clair.";
}
