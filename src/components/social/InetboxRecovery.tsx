import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { call, useInetbox } from "@/services/inetbox";
import { HELP, shellApi } from "@/services/shell";

/**
 * Codes de secours iNetbox (iNetbox 0.23.0) : sans adresse e-mail, ils prouvent qu'un compte est le
 * vôtre. Montrés une seule fois, à la création du compte ou quand on en génère de nouveaux.
 */
const field = "ibox-focusable w-full rounded-xl bg-cream-deep px-4 py-3 text-ink [--ring-radius:1rem]";
const errorText = (e: unknown) => e && typeof e === "object" && "message" in e ? String(e.message) : "iNetbox est momentanément indisponible.";

/** Les codes, une seule fois : copie, puis « C'est noté » les efface de l'écran. */
export function RecoveryCodesCard({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState(false);
  const copy = () => void navigator.clipboard?.writeText(codes.join("\n")).then(() => setCopied(true), () => setCopied(false));
  return <section role="region" aria-label="Vos codes de secours" className="space-y-3 rounded-2xl bg-mint/25 p-4">
    <div>
      <p className="font-display text-lg text-ink">Vos codes de secours</p>
      <p className="text-sm text-ink">Chaque code sert une seule fois, pour choisir un nouveau mot de passe si vous oubliez le vôtre. Gardez-les en lieu sûr : ils ne seront plus affichés.</p>
    </div>
    <ul className="grid grid-cols-2 gap-2">
      {codes.map((code) => <li key={code}><code className="block rounded-lg bg-cream px-3 py-1.5 text-center font-bold tracking-wider text-ink">{code}</code></li>)}
    </ul>
    <div className="flex flex-wrap gap-2">
      <Button icon="copy" data-autofocus onClick={copy}>{copied ? "Codes copiés" : "Copier les codes"}</Button>
      <Button variant="primary" icon="check" onClick={() => useInetbox.getState().showRecoveryCodes(null)}>C’est noté</Button>
    </div>
  </section>;
}

/** Mot de passe oublié : identifiant, code de secours, nouveau mot de passe ; le Discord en dernier recours. */
export function ForgotForm({ username, setUsername, onBack, disabled }: { username: string; setUsername: (v: string) => void; onBack: () => void; disabled: boolean }) {
  const s = useInetbox();
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const secret = password;
    setPassword("");
    if (await s.act("recover", { username: username.trim(), code: code.trim(), password: secret })) setCode("");
  };
  return <form className="space-y-4" onSubmit={(e) => void submit(e)}>
    <div>
      <p className="font-display text-lg text-ink">Mot de passe oublié</p>
      <p className="text-sm text-ink-soft">Utilisez l’un des codes de secours reçus à la création du compte. Vos appareils connectés seront déconnectés.</p>
    </div>
    <label className="block space-y-1 font-bold text-ink"><span>Identifiant</span><input data-focusable data-autofocus className={field} autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} minLength={3} maxLength={24} pattern="[a-zA-Z0-9_]{3,24}" required disabled={disabled} /></label>
    <label className="block space-y-1 font-bold text-ink"><span>Code de secours</span><input data-focusable className={`${field} font-mono uppercase tracking-wider`} autoComplete="one-time-code" spellCheck={false} placeholder="XXXX-XXXX-XXXX-XXXX" value={code} onChange={(e) => setCode(e.target.value)} minLength={16} maxLength={24} required disabled={disabled} /></label>
    <label className="block space-y-1 font-bold text-ink"><span>Nouveau mot de passe · 12 caractères minimum</span><input data-focusable className={field} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={12} maxLength={128} required disabled={disabled} /></label>
    <div className="flex flex-wrap items-center gap-2">
      <Button type="submit" variant="primary" disabled={disabled || s.status === "connecting"}>{s.busy ? "Patientez…" : "Changer le mot de passe"}</Button>
      <Button type="button" variant="ghost" icon="back" onClick={onBack}>Retour</Button>
    </div>
    <div className="space-y-2 border-t border-ink/8 pt-3">
      <p className="text-sm text-ink-soft">Plus aucun code de secours ? Écrivez-nous sur le Discord d’iBox avec votre identifiant. Un responsable vous demandera des preuves que le compte est le vôtre.</p>
      <Button type="button" variant="ghost" icon="globe" onClick={() => void shellApi.openHelp(HELP.discord)}>Ouvrir le Discord</Button>
    </div>
  </form>;
}

/** Paramètres › Vous › iNetbox : codes restants (alerte sous 3), nouveaux codes, nouveau mot de passe. */
export function AccountSecurity({ disabled }: { disabled: boolean }) {
  const userId = useInetbox((s) => s.user?.id);
  const shown = useInetbox((s) => s.recoveryCodes);
  const [status, setStatus] = useState<{ remaining: number; total: number } | null>(null);
  const [open, setOpen] = useState<"codes" | "password" | null>(null);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => {
    if (!userId) return;
    let live = true;
    // serveur d'avant la 0.23.0 : pas de codes de secours, la section reste cachée
    call<{ remaining: number; total: number }>("recoveryStatus").then((r) => live && setStatus(r), () => live && setStatus(null));
    return () => { live = false; };
  }, [userId, shown]);
  if (!status) return null;
  const toggle = (which: "codes" | "password") => { setOpen(open === which ? null : which); setError(null); setDone(null); setCurrent(""); setNext(""); };
  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError(null); setDone(null);
    try { await work(); setOpen(null); } catch (e) { setError(errorText(e)); } finally { setBusy(false); setCurrent(""); setNext(""); }
  };
  const regenerate = (e: FormEvent) => { e.preventDefault(); const password = current; void run(async () => {
    const r = await call<{ codes: string[] }>("regenerateRecovery", { password });
    useInetbox.getState().showRecoveryCodes(r.codes);
  }); };
  const change = (e: FormEvent) => { e.preventDefault(); const body = { password: next, ...(current ? { currentPassword: current } : {}) }; void run(async () => {
    await call("changePassword", body);
    setDone("Mot de passe changé. Vos autres appareils sont déconnectés.");
  }); };
  const low = status.remaining < 3;
  return <section className="space-y-3 rounded-2xl bg-cream-deep/60 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1">
        <p className="font-bold text-ink">Mes codes de secours</p>
        <p role={low ? "alert" : undefined} className={low ? "text-sm font-bold text-ink" : "text-sm text-ink-soft"}>
          {status.total === 0 ? "Aucun code de secours : créez-en pour pouvoir retrouver votre compte si vous oubliez votre mot de passe."
            : low ? `Il ne reste que ${status.remaining} code${status.remaining > 1 ? "s" : ""} de secours : générez-en de nouveaux.`
            : `Codes de secours restants : ${status.remaining}.`}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button icon="key" disabled={disabled || busy} aria-expanded={open === "codes"} onClick={() => toggle("codes")}>{status.total === 0 ? "Créer mes codes…" : "Nouveaux codes…"}</Button>
        <Button icon="lock" disabled={disabled || busy} aria-expanded={open === "password"} onClick={() => toggle("password")}>Changer le mot de passe…</Button>
      </div>
    </div>
    {error && <p role="alert" className="rounded-xl bg-peach/25 p-3 text-sm font-bold text-ink">{error}</p>}
    {done && <p role="status" className="rounded-xl bg-mint/25 p-3 text-sm font-bold text-ink">{done}</p>}
    {open === "codes" && <form className="space-y-3" onSubmit={regenerate}>
      <p className="text-sm text-ink">{status.total === 0 ? "Dix codes vont être créés." : "Dix nouveaux codes remplacent les anciens, qui ne marcheront plus."}</p>
      <label className="block space-y-1 font-bold text-ink"><span>Mot de passe</span><input data-focusable data-autofocus className={field} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} maxLength={128} required disabled={disabled || busy} /></label>
      <Button type="submit" variant="primary" disabled={disabled || busy}>{busy ? "Patientez…" : "Générer les codes"}</Button>
    </form>}
    {open === "password" && <form className="space-y-3" onSubmit={change}>
      <label className="block space-y-1 font-bold text-ink"><span>Mot de passe actuel · facultatif sur un appareil connecté depuis plus de 24 h</span><input data-focusable data-autofocus className={field} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} maxLength={128} disabled={disabled || busy} /></label>
      <label className="block space-y-1 font-bold text-ink"><span>Nouveau mot de passe · 12 caractères minimum</span><input data-focusable className={field} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} minLength={12} maxLength={128} required disabled={disabled || busy} /></label>
      <Button type="submit" variant="primary" disabled={disabled || busy}>{busy ? "Patientez…" : "Changer le mot de passe"}</Button>
    </form>}
  </section>;
}
