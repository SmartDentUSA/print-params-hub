import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { LogOut } from "lucide-react";
import type { Session } from "@supabase/supabase-js";
import { AuthPage } from "@/components/AuthPage";
import { CrmHome } from "@/components/crm/CrmHome";
import { CrmLogin, CRM_SESSION_ALIVE_KEY, CRM_SESSION_ONLY_KEY } from "@/components/crm/CrmLogin";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";

/** CRM do vendedor logado: a equipe entra com celular e senha; administradores, com e-mail. */
export default function CrmFunil() {
  const navigate = useNavigate();
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  const [adminLogin, setAdminLogin] = useState(false);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    (async () => {
      // "Lembrar meu acesso" desmarcado: a sessão vale só enquanto o navegador estiver aberto.
      let expired = false;
      try { expired = localStorage.getItem(CRM_SESSION_ONLY_KEY) === "1" && sessionStorage.getItem(CRM_SESSION_ALIVE_KEY) !== "1"; } catch { /* ignore */ }
      if (expired) await supabase.auth.signOut();
      const { data } = await supabase.auth.getSession();
      setSession(data.session);
    })();
    return () => subscription.unsubscribe();
  }, []);

  if (session === undefined) return <div className="min-h-screen bg-background" />;
  if (!session) {
    if (!adminLogin) return <CrmLogin onAdminLogin={() => setAdminLogin(true)} />;
    return (
      <div>
        <AuthPage onAuthSuccess={() => undefined} />
        <div className="fixed inset-x-0 bottom-6 flex justify-center">
          <Button variant="outline" onClick={() => setAdminLogin(false)}>Voltar para a entrada da equipe</Button>
        </div>
      </div>
    );
  }
  return (
    <div className="min-h-screen bg-background">
      <header className="flex items-center justify-between border-b bg-card px-4 py-2.5 sm:px-6">
        <p className="text-sm font-semibold">Smart Dent · CRM</p>
        <Button variant="ghost" size="sm" onClick={async () => { await supabase.auth.signOut(); navigate("/crm", { replace: true }); }}>
          <LogOut className="h-4 w-4" /> Sair
        </Button>
      </header>
      <main className="px-4 py-5 sm:px-6"><CrmHome /></main>
    </div>
  );
}
