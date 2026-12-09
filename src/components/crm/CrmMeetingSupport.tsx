import { BookOpen, ExternalLink, Facebook, FileText, Globe, Instagram, Linkedin, MessageCircle, Music2, PlayCircle, Share2, Youtube } from "lucide-react";
import { professionalShareUrl, type MeetingSupport } from "@/lib/crm/meetingReport";

function Block({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border bg-card p-3">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h4>
      {hint && <p className="mb-1.5 text-[11px] text-muted-foreground">{hint}</p>}
      <div className="mt-1.5 text-sm">{children}</div>
    </section>
  );
}
const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-xs text-muted-foreground">{children}</p>;
const place = (cidade?: string, uf?: string, km?: number) => [[cidade, uf].filter(Boolean).join("/"), km != null ? (km === 0 ? "mesma cidade" : `${km} km`) : ""].filter(Boolean).join(" · ");
const Tag = ({ children }: { children: React.ReactNode }) => <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">{children}</span>;

const MATERIAL_ICON = { video: PlayCircle, ebook: BookOpen, documento: FileText, artigo: ExternalLink } as const;
const MATERIAL_LABEL = { video: "Vídeo", ebook: "E-book", documento: "Documento", artigo: "Conteúdo" } as const;

function IconLink({ href, label, children }: { href?: string; label: string; children: React.ReactNode }) {
  if (!href) return null;
  return <a href={href} target="_blank" rel="noreferrer" aria-label={label} title={label} className="inline-flex h-7 w-7 items-center justify-center rounded-md border text-muted-foreground hover:bg-muted hover:text-foreground">{children}</a>;
}

/** Apoio à reunião anexado pelo sistema: região (30 km da cidade da pessoa), depoimentos, profissionais, clientes e materiais. */
export function MeetingSupportBlocks({ s }: { s: MeetingSupport }) {
  const region = s.regiao ? `até ${s.regiao.raio_km} km de ${s.regiao.cidade}/${s.regiao.uf}` : undefined;
  const noRegion = !s.regiao;
  // Briefings e relatórios antigos não têm região: só mostram as listas que já traziam.
  const legacy = s.regiao === undefined;
  const show = (xs?: unknown[]) => !legacy || !!xs?.length;
  return (
    <>
      {show(s.clientes) && <Block title="Clientes Smart Dent na região" hint={region}>
        {noRegion ? <Empty>Cidade ou CEP da pessoa não cadastrados; preencha em Informações do Contato.</Empty> : !s.clientes?.length ? <Empty>Nenhum cliente encontrado nesse raio.</Empty> : (
          <ul className="space-y-1.5">{s.clientes.map((c, k) => (
            <li key={k}>
              <p className="flex flex-wrap items-center gap-1.5"><span className="font-medium">{c.nome}</span>{c.mesmo_produto && <Tag>mesmo produto</Tag>}</p>
              <p className="text-xs text-muted-foreground">{[place(c.cidade, c.uf, c.km), c.especialidade, c.comprou].filter(Boolean).join(" · ")}</p>
            </li>
          ))}</ul>
        )}
      </Block>}
      {show(s.depoimentos) && <Block title="Depoimentos de clientes da região" hint={region}>
        {noRegion ? <Empty>Sem cidade da pessoa não é possível calcular a região.</Empty> : !s.depoimentos?.length ? <Empty>Nenhum depoimento nesse raio.</Empty> : (
          <ul className="space-y-1">{s.depoimentos.map((d, k) => (
            <li key={k}><a href={d.url} target="_blank" rel="noreferrer" className="inline-flex items-start gap-1 text-primary underline"><ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0" />{d.titulo}</a><span className="text-xs text-muted-foreground"> · {place(d.cidade, d.uf, d.km)}</span></li>
          ))}</ul>
        )}
      </Block>}
      {show(s.profissionais) && <Block title="Profissionais cadastrados da região" hint={region}>
        {noRegion ? <Empty>Sem cidade da pessoa não é possível calcular a região.</Empty> : !s.profissionais?.length ? <Empty>Nenhum profissional cadastrado nesse raio.</Empty> : (
          <ul className="space-y-2.5">{s.profissionais.map((p, k) => {
            const share = professionalShareUrl(p);
            return (
              <li key={k}>
                <p className="flex flex-wrap items-center gap-1.5"><span className="font-medium">{p.nome}</span>{p.mesma_solucao && <Tag>mesma solução</Tag>}{p.mesma_area && <Tag>mesma área</Tag>}</p>
                <p className="text-xs text-muted-foreground">{[place(p.cidade, p.uf, p.km), p.especialidade, p.area_atuacao].filter(Boolean).join(" · ")}</p>
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  <IconLink href={p.instagram} label={`Instagram de ${p.nome}`}><Instagram className="h-3.5 w-3.5" /></IconLink>
                  <IconLink href={p.site} label={`Site de ${p.nome}`}><Globe className="h-3.5 w-3.5" /></IconLink>
                  <IconLink href={p.youtube} label={`YouTube de ${p.nome}`}><Youtube className="h-3.5 w-3.5" /></IconLink>
                  <IconLink href={p.tiktok} label={`TikTok de ${p.nome}`}><Music2 className="h-3.5 w-3.5" /></IconLink>
                  <IconLink href={p.linkedin} label={`LinkedIn de ${p.nome}`}><Linkedin className="h-3.5 w-3.5" /></IconLink>
                  <IconLink href={p.facebook} label={`Facebook de ${p.nome}`}><Facebook className="h-3.5 w-3.5" /></IconLink>
                  <IconLink href={p.whatsapp ? `https://wa.me/${p.whatsapp}` : undefined} label={`WhatsApp de ${p.nome}`}><MessageCircle className="h-3.5 w-3.5" /></IconLink>
                  {share && <a href={share} target="_blank" rel="noreferrer" aria-label={`Compartilhar contato de ${p.nome} no WhatsApp`} className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs hover:bg-muted"><Share2 className="h-3.5 w-3.5" /> Compartilhar contato</a>}
                </div>
              </li>
            );
          })}</ul>
        )}
      </Block>}
      {show(s.materiais) && <Block title="Materiais do produto de interesse" hint="Vídeos, e-books, documentos e conteúdos para enviar">
        {!s.materiais?.length ? <Empty>Nenhum material vinculado a este produto no catálogo.</Empty> : (
          <ul className="space-y-1">{s.materiais.map((m, k) => {
            const Icon = MATERIAL_ICON[m.tipo] ?? ExternalLink;
            return <li key={k}><a href={m.url} target="_blank" rel="noreferrer" className="inline-flex items-start gap-1 text-primary underline"><Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />{m.titulo}</a><span className="text-xs text-muted-foreground"> · {MATERIAL_LABEL[m.tipo] ?? "Link"}</span></li>;
          })}</ul>
        )}
      </Block>}
    </>
  );
}

export default MeetingSupportBlocks;
