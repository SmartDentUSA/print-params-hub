import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { LogOut, Smartphone } from "lucide-react";
import type { Session } from "@supabase/supabase-js";
import { AuthPage } from "@/components/AuthPage";
import { CrmBoard } from "@/components/crm/CrmBoard";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";

/** Funil de vendas do vendedor logado (login por e-mail ou pelo celular da equipe). */
export default function CrmFunil() {
  const navigate = useNavigate();
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    return () => subscription.unsubscribe();
  }, []);

  if (session === undefined) return <div className="min-h-screen bg-background" />;
  if (!session) {
    return (
      <div>
        <AuthPage onAuthSuccess={() => undefined} />
        <div className="fixed inset-x-0 bottom-6 flex justify-center">
          <Button asChild variant="outline"><Link to="/entrar?next=/crm"><Smartphone className="h-4 w-4" /> Entrar com o celular da equipe</Link></Button>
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
      <main className="px-4 py-5 sm:px-6"><CrmBoard /></main>
    </div>
  );
}
