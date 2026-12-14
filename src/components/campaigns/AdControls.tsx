import { useState } from 'react';
import { Loader2, Pause, Play, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAdControl, type AdControlRequest } from '@/hooks/social/useZernioAds';

export interface AdControlTarget {
  kind: 'campaign' | 'ad';
  name: string;
  platform: string;
  /** Chave liga/desliga do próprio item. */
  switchedOn: boolean | null;
  campaignId?: string;
  adId?: string;
  adSetId?: string;
  budget?: { amount?: number; type?: string } | null;
  /** Onde o orçamento é definido: na campanha ou no conjunto de anúncios. */
  budgetLevel?: string;
  currency?: string;
}

function money(v: number, currency = 'BRL') {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(v);
}

function budgetRequest(t: AdControlTarget, amount: number): AdControlRequest | null {
  const budgetType = t.budget?.type === 'lifetime' ? 'lifetime' : 'daily';
  if (t.kind === 'campaign') {
    if (!t.campaignId) return null;
    return { action: 'campaign_budget', campaignId: t.campaignId, platform: t.platform, amount, budgetType };
  }
  if (!t.adSetId) return null;
  return { action: 'adset_budget', adSetId: t.adSetId, platform: t.platform, amount, budgetType };
}

/** Motivo de o orçamento não poder ser alterado nesta linha, ou null. */
function budgetBlock(t: AdControlTarget): string | null {
  if (!t.budget?.amount) return 'Sem orçamento informado nesta linha';
  if (t.kind === 'campaign') {
    return t.budgetLevel && t.budgetLevel !== 'campaign'
      ? 'O orçamento é definido nos anúncios desta campanha'
      : null;
  }
  if (t.budgetLevel === 'campaign') return 'O orçamento é definido na campanha';
  if (!t.adSetId) return 'Conjunto de anúncios não identificado';
  return null;
}

export function AdControls({ target }: { target: AdControlTarget }) {
  const control = useAdControl();
  const [confirm, setConfirm] = useState<'active' | 'paused' | null>(null);
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [value, setValue] = useState('');

  const label = target.kind === 'campaign' ? 'campanha' : 'anúncio';
  const blocked = budgetBlock(target);
  const typeLabel = target.budget?.type === 'lifetime' ? 'total' : 'por dia';
  const amount = Number(value.replace(',', '.'));
  const amountOk = value.trim() !== '' && Number.isFinite(amount) && amount >= 1;

  const run = (request: AdControlRequest, done: string, after: () => void) =>
    control.mutate(request, {
      onSuccess: () => { toast.success(done); after(); },
      onError: (e) => toast.error(e instanceof Error ? e.message : 'Não foi possível concluir a alteração.'),
    });

  const applyStatus = () => {
    if (!confirm) return;
    const request: AdControlRequest | null =
      target.kind === 'campaign'
        ? target.campaignId
          ? { action: 'campaign_status', campaignId: target.campaignId, platform: target.platform, status: confirm }
          : null
        : target.adId
          ? { action: 'ad_status', adId: target.adId, status: confirm }
          : null;
    if (!request) return;
    const done = confirm === 'paused'
      ? `${target.kind === 'campaign' ? 'Campanha pausada' : 'Anúncio pausado'}`
      : `${target.kind === 'campaign' ? 'Campanha ativada' : 'Anúncio ativado'}`;
    run(request, done, () => setConfirm(null));
  };

  const applyBudget = () => {
    const request = amountOk ? budgetRequest(target, amount) : null;
    if (!request) return;
    run(request, 'Orçamento alterado', () => setBudgetOpen(false));
  };

  return (
    <div className="flex items-center gap-1 whitespace-nowrap">
      {target.switchedOn === true && (
        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setConfirm('paused')}>
          <Pause className="mr-1 h-3 w-3" /> Pausar
        </Button>
      )}
      {target.switchedOn === false && (
        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setConfirm('active')}>
          <Play className="mr-1 h-3 w-3" /> Ativar
        </Button>
      )}
      <Button
        size="sm"
        variant="outline"
        className="h-7 px-2 text-xs"
        disabled={!!blocked}
        title={blocked ?? 'Mudar orçamento'}
        onClick={() => { setValue(String(target.budget?.amount ?? '')); setBudgetOpen(true); }}
      >
        <Wallet className="mr-1 h-3 w-3" /> Orçamento
      </Button>

      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && !control.isPending && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === 'paused' ? `Pausar ${label}?` : `Ativar ${label}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              <span className="block font-medium text-foreground">{target.name}</span>
              {confirm === 'paused'
                ? target.kind === 'campaign'
                  ? 'Todos os anúncios desta campanha param de ser exibidos até você ativar de novo.'
                  : 'Só este anúncio para de ser exibido; os outros da campanha continuam.'
                : target.kind === 'campaign'
                  ? 'A campanha volta a investir. Anúncios pausados um a um continuam pausados.'
                  : 'O anúncio volta a ser exibido se a campanha dele estiver ativa.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={control.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={control.isPending}
              onClick={(e) => { e.preventDefault(); applyStatus(); }}
            >
              {control.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {confirm === 'paused' ? 'Pausar' : 'Ativar'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={budgetOpen} onOpenChange={(o) => !control.isPending && setBudgetOpen(o)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Mudar orçamento</DialogTitle>
            <DialogDescription>
              <span className="block font-medium text-foreground">{target.name}</span>
              Orçamento atual: {money(target.budget?.amount ?? 0, target.currency)} {typeLabel}.
              {target.kind === 'ad' && ' Vale para todos os anúncios do mesmo conjunto.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="ad-budget-value">Novo orçamento {typeLabel} ({target.currency ?? 'BRL'})</Label>
            <Input
              id="ad-budget-value"
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') applyBudget(); }}
            />
            {amountOk && amount !== target.budget?.amount && (
              <p className="text-sm text-muted-foreground">
                De {money(target.budget?.amount ?? 0, target.currency)} para{' '}
                <span className="font-medium text-foreground">{money(amount, target.currency)}</span> {typeLabel}.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBudgetOpen(false)} disabled={control.isPending}>Cancelar</Button>
            <Button onClick={applyBudget} disabled={!amountOk || amount === target.budget?.amount || control.isPending}>
              {control.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Salvar orçamento
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
