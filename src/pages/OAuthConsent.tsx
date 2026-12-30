import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { AuthPage } from "@/components/AuthPage";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

type AuthorizationDetails = { client?: { name?: string | null } | null; redirect_url?: string | null; redirect_to?: string | null } | null;
type OAuthApi = {
  getAuthorizationDetails: (id: string) => Promise<{ data: AuthorizationDetails; error: { message: string } | null }>;
  approveAuthorization: (id: string) => Promise<{ data: AuthorizationDetails; error: { message: string } | null }>;
  denyAuthorization: (id: string) => Promise<{ data: AuthorizationDetails; error: { message: string } | null }>;
};
const oauth = () => (supabase.auth as unknown as { oauth?: OAuthApi }).oauth;

/** Autorização de assistentes externos: a pessoa entra com a própria conta e aprova (ou recusa) a conexão. */
export default function OAuthConsent() {
  const [params] = useSearchParams();
  const authorizationId = params.get("authorization_id") ?? "";
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [details, setDetails] = useState<AuthorizationDetails>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSignedIn(!!data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => setSignedIn(!!session));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    (async () => {
      if (!authorizationId) return setError("Pedido de autorização ausente ou expirado.");
      const api = oauth();
      if (!api) return setError("A autorização de assistentes externos não está disponível neste ambiente.");
      const { data, error: e } = await api.getAuthorizationDetails(authorizationId);
      if (!active) return;
      if (e) return setError(e.message);
      const immediate = data?.redirect_url ?? data?.redirect_to;
      if (immediate && !data?.client) { window.location.href = immediate; return; }
      setDetails(data);
    })();
    return () => { active = false; };
  }, [signedIn, authorizationId]);

  async function decide(approve: boolean) {
    const api = oauth();
    if (!api) return;
    setBusy(true);
    const { data, error: e } = approve ? await api.approveAuthorization(authorizationId) : await api.denyAuthorization(authorizationId);
    if (e) { setBusy(false); return setError(e.message); }
    const target = data?.redirect_url ?? data?.redirect_to;
    if (!target) { setBusy(false); return setError("O servidor de autorização não devolveu o endereço de retorno."); }
    window.location.href = target;
  }

  if (signedIn === null) return <main className="min-h-screen flex items-center justify-center text-muted-foreground">Carregando…</main>;
  if (!signedIn) return <AuthPage onAuthSuccess={() => setSignedIn(true)} />;

  const clientName = details?.client?.name || "o assistente";
  return (
    <main className="min-h-screen flex items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Conectar {clientName} à sua conta</CardTitle>
          <CardDescription>
            {error
              ? `Não foi possível carregar este pedido de autorização: ${error}`
              : details
                ? `${clientName} poderá consultar o Sistema B em seu nome, com as mesmas permissões da sua conta.`
                : "Carregando o pedido de autorização…"}
          </CardDescription>
        </CardHeader>
        {details && !error && (
          <CardContent className="flex gap-3">
            <Button disabled={busy} onClick={() => decide(true)}>Aprovar</Button>
            <Button disabled={busy} variant="outline" onClick={() => decide(false)}>Recusar</Button>
          </CardContent>
        )}
      </Card>
    </main>
  );
}
