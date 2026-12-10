import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { eventInternalIndicators } from "@/lib/eventInternalIndicators";
import type { EventSpeaker } from "./EventSpeakersFields";

export default function EventInternalIndicators({ speakers, areas, specialties }: { speakers: EventSpeaker[]; areas: string[]; specialties: string[] }) {
  return (
    <section aria-label="Indicadores internos do evento" className="space-y-2">
      <h3 className="text-sm font-semibold">Indicadores das palestras <span className="text-xs font-normal text-muted-foreground">· Uso interno</span></h3>
      <div className="flex flex-wrap gap-2">
        {eventInternalIndicators(speakers, areas, specialties).map(({ label, items }) => (
          <Popover key={label}>
            <PopoverTrigger asChild>
              <Button type="button" variant="outline" aria-label={`${label}: ${items.length}`} className="h-[66px] w-[76px] shrink-0 flex-col justify-between gap-0 whitespace-normal rounded-lg bg-card px-1 py-1.5 text-card-foreground">
                <span className="flex h-[33px] items-center text-[9px] font-semibold leading-[11px]">{label}</span>
                <span className="text-sm font-bold leading-[18px] tabular-nums">{items.length}</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent className="max-h-64 overflow-y-auto" align="start">
              <h4 className="mb-2 text-sm font-semibold">{label}</h4>
              {items.length ? <ul className="space-y-1 text-xs">{items.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul> : <p className="text-xs text-muted-foreground">Nenhum dado cadastrado.</p>}
            </PopoverContent>
          </Popover>
        ))}
      </div>
    </section>
  );
}