/** Existing leads retain their canonical name; only the public alias is editable. */
export function professionalNameFields(nome: string, displayName: string, existingLead: boolean) {
  const publicName = displayName.trim() || null;
  return existingLead
    ? { prof_display_name: publicName }
    : { nome: nome.trim(), prof_display_name: publicName };
}