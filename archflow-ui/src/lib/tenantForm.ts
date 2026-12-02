/**
 * O id sugerido a partir do nome (RCHFLW-241): sem acentos nem pontuação — "qa8-AU-Ação Têxtil" virava
 * "qa8-au-ação_têxtil", que o servidor passou a recusar. Letras, dígitos, _ e -, até 64.
 */
export function sugerirIdDoTenant(nome: string): string {
  return nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
    .replace(/\s+/g, '_').replace(/[^a-z0-9_-]/g, '').slice(0, 64)
}

/** A mesma regra de TenantControllerImpl.createTenant. */
export function idDoTenantValido(id: string): boolean {
  return /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/.test(id)
}

/** A mesma forma mínima do servidor: algo@algo.algo, sem espaços, até 254. */
export function emailValido(email: string): boolean {
  const v = email.trim()
  return v.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)
}
