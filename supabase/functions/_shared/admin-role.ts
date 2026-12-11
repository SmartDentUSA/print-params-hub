// Confere o papel no servidor com o cliente de serviço, depois que o Auth já
// validou o usuário. Uma falha de leitura nunca pode ser confundida com "não admin".
// deno-lint-ignore no-explicit-any
export async function isAdminUser(service: any, userId: string): Promise<boolean> {
  const { data, error } = await service.from("user_roles")
    .select("role").eq("user_id", userId).eq("role", "admin").limit(1);
  if (error) throw new Error("Não foi possível confirmar a permissão de administrador.", { cause: error });
  return (data ?? []).length > 0;
}
