import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { CatalogProductCombobox } from "@/components/smartops/forms/CatalogProductCombobox";
import { buildCatalogProductOptions, type CatalogRow } from "@/lib/catalogProductOptions";
import { PRODUCT_CATALOG_ENTITY_TYPES } from "@/lib/catalogEntityTypes";

/** Produto do portfólio ligado a uma palestra (uso interno da equipe). */
export default function EventProductPicker({
  productId,
  productName,
  onChange,
}: {
  productId?: string;
  productName?: string;
  onChange: (id: string | null, name: string | null) => void;
}) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["event-portfolio-products"],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("system_a_catalog")
        .select("id, name, category, active, product_category")
        .in("category", [...PRODUCT_CATALOG_ENTITY_TYPES])
        .eq("active", true)
        .order("name");
      if (error) throw error;
      return (data || []) as CatalogRow[];
    },
  });

  const options = useMemo(
    () =>
      buildCatalogProductOptions(
        data || [],
        // O produto já salvo continua visível mesmo que tenha saído do catálogo.
        productId ? [{ id: productId, name: productName || null, category: null }] : [],
      ),
    [data, productId, productName],
  );

  return (
    <div>
      <CatalogProductCombobox
        value={productId || null}
        options={options}
        loading={isLoading}
        placeholder="Selecionar produto do portfólio"
        onChange={onChange}
      />
      {isError && <p className="pt-1 text-[11px] text-destructive">Não foi possível carregar os produtos.</p>}
    </div>
  );
}
