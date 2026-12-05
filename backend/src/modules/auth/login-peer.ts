import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { Request } from 'express';
import { loopbackPeer } from '../../config/loopback';

/** Encabezado que solo el proxy local escribe; nunca confiar en el del cliente. */
export const clientAddressHeader = 'x-trasu-client-ip';
const unidentified = 'proxy:unidentified';

export function matchesProxySecret(proof: string, secret: string): boolean {
  if (!/^[A-Za-z0-9_-]{43}$/.test(proof)) return false;
  const presented = Buffer.from(proof);
  const configured = Buffer.from(secret);
  return (
    presented.length === configured.length &&
    timingSafeEqual(presented, configured)
  );
}

/**
 * Clave del límite de intentos de login.
 *
 * Tras el proxy de producción todas las conexiones llegan desde loopback, así
 * que `remoteAddress` no distingue a los clientes. Solo si la petición viene de
 * loopback y trae la prueba secreta del proxy se usa la dirección que este
 * escribió en `X-TRASU-Client-IP`. Sin prueba, el encabezado se ignora. Si el
 * proxy no la entrega o no es una IP válida, todos comparten un cupo único
 * (falla cerrada).
 */
export function loginPeer(request: Request, secret: string): string {
  const direct = request.socket.remoteAddress ?? 'unknown';
  const proof = request.headers['x-trasu-proxy-proof'];
  if (
    !secret ||
    !loopbackPeer(request.socket.remoteAddress) ||
    typeof proof !== 'string' ||
    !matchesProxySecret(proof, secret)
  ) {
    return direct;
  }
  const claimed = request.headers[clientAddressHeader];
  if (typeof claimed !== 'string') return unidentified;
  const address = claimed.trim().replace(/^::ffff:(?=\d+\.)/i, '');
  return isIP(address) === 0 ? unidentified : `client:${address.toLowerCase()}`;
}
