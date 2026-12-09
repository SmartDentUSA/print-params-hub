import { useState } from "react";
import { Loader2 } from "lucide-react";
import bg from "@/assets/crm/crm-login-bg.png.asset.json";
import logo from "@/assets/smartdent-logo-light.png.asset.json";
import { PhoneInputWithDDI } from "@/components/PhoneInputWithDDI";
import { restoredCrmPhone, validCrmPhone } from "@/lib/crm/loginPhone";
import { phoneLogin } from "@/lib/teamLogin";
import { newPasswordError } from "@/lib/teamPassword";
import { resolveAssetUrl } from "@/utils/assetUrl";

export const CRM_PHONE_KEY = "crm_login_phone";
export const CRM_SESSION_ONLY_KEY = "crm_session_only";
export const CRM_SESSION_ALIVE_KEY = "crm_session_alive";

const stored = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };

const FIELD = "h-12 w-full rounded-full border border-white/10 bg-white/10 px-6 text-[15px] text-white placeholder:text-white/70 outline-none transition focus:border-[#FF7A1A] focus:bg-white/15 focus:ring-2 focus:ring-[#FF7A1A]/30";

/** Entrada do CRM para a equipe: celular + senha, sobre vidro. A senha inicial precisa ser trocada no primeiro acesso. */
export function CrmLogin({ onAdminLogin }: { onAdminLogin?: () => void }) {
  const [initialPhone] = useState(() => restoredCrmPhone(stored(CRM_PHONE_KEY), stored("crm_login_country")));
  const [phone, setPhone] = useState(initialPhone.phone);
  const [countryCode, setCountryCode] = useState(initialPhone.countryCode);
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(() => stored(CRM_SESSION_ONLY_KEY) !== "1");
  const [step, setStep] = useState<"login" | "change">("login");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgot, setForgot] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (step === "change") {
      const problem = newPasswordError(next, confirm);
      if (problem) { setError(problem); return; }
    }
    setBusy(true);
    try {
      try {
        if (remember) { localStorage.setItem(CRM_PHONE_KEY, phone); localStorage.setItem("crm_login_country", countryCode); localStorage.removeItem(CRM_SESSION_ONLY_KEY); }
        else { localStorage.removeItem(CRM_PHONE_KEY); localStorage.removeItem("crm_login_country"); localStorage.setItem(CRM_SESSION_ONLY_KEY, "1"); }
        sessionStorage.setItem(CRM_SESSION_ALIVE_KEY, "1");
      } catch { /* armazenamento indisponível: segue sem lembrar */ }
      const r = await phoneLogin({ phone, password, newPassword: step === "change" ? next : undefined, teamOnly: true });
      if (r.status === "ok") return; // a página troca sozinha quando a sessão abre
      if (r.status === "must_change") { if (step === "change") setError(r.message); setStep("change"); return; }
      if (r.status === "password_required") setStep("login");
      setError(r.message);
    } finally { setBusy(false); }
  };

  const ready = validCrmPhone(phone, countryCode) && password.length > 0 && (step === "login" || (next.length > 0 && confirm.length > 0));

  return (
    <main
      className="flex min-h-screen items-center justify-center bg-[#030817] bg-cover bg-center px-4 py-10 md:justify-start md:pl-[6vw]"
      style={{ backgroundImage: `url(${resolveAssetUrl(bg.url)})` }}
    >
      <section
        aria-label="Entrar no CRM"
        className="w-full max-w-[440px] rounded-[36px] border border-white/25 bg-white/[0.07] px-7 py-10 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.7),inset_0_1px_0_rgba(255,255,255,0.25)] backdrop-blur-xl sm:px-10"
        style={{ WebkitBackdropFilter: "blur(24px)" }}
      >
        <header className="mb-6 flex flex-col items-center text-center text-white">
          <img src={resolveAssetUrl(logo.url)} alt="Smart Dent" className="h-12 w-auto" />
          <p className="mt-2 text-2xl italic leading-none">
            Smart <span className="font-semibold">Ops</span><sup className="ml-0.5 text-sm font-semibold not-italic text-[#FF7A1A]">360</sup>
          </p>
          <p className="mt-2 text-[10px] tracking-[0.28em] text-white/85">Omnichannel Intelligence System</p>
        </header>

        <form onSubmit={submit} className="space-y-3.5">
          {step === "login" ? (
            <>
              <PhoneInputWithDDI value={phone} onChange={setPhone} onCountryChange={setCountryCode} initialCountryCode={initialPhone.countryCode} placeholder="Celular" inputClassName={`${FIELD} px-4`} countryClassName="h-12 rounded-full" required />
              <input aria-label="Senha" className={FIELD} placeholder="Senha" type="password" autoComplete="current-password" maxLength={72} value={password} onChange={(e) => setPassword(e.target.value)} required />
              <div className="flex items-center justify-between gap-2 whitespace-nowrap px-1 pt-1 text-xs text-white sm:text-[13px]">
                <label className="flex cursor-pointer items-center gap-2">
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-4 w-4 rounded accent-[#FF7A1A]" />
                  Lembrar meu acesso
                </label>
                <button type="button" className="underline underline-offset-2 hover:text-[#FF7A1A]" aria-expanded={forgot} onClick={() => setForgot((v) => !v)}>Esqueci minha senha</button>
              </div>
              {forgot && (
                <p role="note" className="rounded-2xl border border-white/15 bg-white/10 px-4 py-3 text-xs leading-relaxed text-white/90">
                  Peça a um administrador para redefinir a sua senha (CRM → Vendedores). Você volta a entrar com a senha inicial e cria uma nova em seguida.
                </p>
              )}
            </>
          ) : (
            <>
              <p className="px-1 text-sm text-white/90">Primeiro acesso: crie a sua senha (mínimo de 8 caracteres) para continuar.</p>
              <input aria-label="Nova senha" className={FIELD} placeholder="Nova senha" type="password" autoComplete="new-password" maxLength={72} value={next} onChange={(e) => setNext(e.target.value)} required autoFocus />
              <input aria-label="Repita a nova senha" className={FIELD} placeholder="Repita a nova senha" type="password" autoComplete="new-password" maxLength={72} value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
            </>
          )}

          {error && <p role="alert" className="rounded-2xl border border-red-400/40 bg-red-500/15 px-4 py-2.5 text-sm text-red-100">{error}</p>}

          <button type="submit" disabled={busy || !ready} className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#FF7A1A] text-lg font-bold text-white transition hover:bg-[#ff8b36] disabled:cursor-not-allowed disabled:opacity-60">
            {busy && <Loader2 className="h-5 w-5 animate-spin" />}
            {step === "change" ? "Salvar e entrar" : "Entrar"}
          </button>
          {step === "change" && (
            <button type="button" className="w-full text-center text-xs text-white/80 underline underline-offset-2" onClick={() => { setStep("login"); setError(null); setNext(""); setConfirm(""); }}>Voltar</button>
          )}
        </form>

        {onAdminLogin && step === "login" && (
          <button type="button" onClick={onAdminLogin} className="mt-6 w-full text-center text-xs text-white/60 underline-offset-2 hover:text-white hover:underline">Entrar como administrador</button>
        )}
      </section>
    </main>
  );
}

export default CrmLogin;
