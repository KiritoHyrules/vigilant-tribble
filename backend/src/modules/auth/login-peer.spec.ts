import { randomBytes } from 'node:crypto';
import type { Request } from 'express';
import { clientAddressHeader, loginPeer } from './login-peer';

const secret = randomBytes(32).toString('base64url');

function req(
  remoteAddress: string | undefined,
  headers: Record<string, string | string[]> = {},
): Request {
  return { socket: { remoteAddress }, headers } as unknown as Request;
}

const trusted = (client?: string | string[]) =>
  req('127.0.0.1', {
    'x-trasu-proxy-proof': secret,
    ...(client === undefined ? {} : { [clientAddressHeader]: client }),
  });

describe('loginPeer', () => {
  it('distingue clientes que llegan por el proxy local con prueba válida', () => {
    expect(loginPeer(trusted('203.0.113.7'), secret)).toBe(
      'client:203.0.113.7',
    );
    expect(loginPeer(trusted('198.51.100.9'), secret)).not.toBe(
      loginPeer(trusted('203.0.113.7'), secret),
    );
  });

  it('acepta IPv6 y normaliza IPv4 mapeada', () => {
    expect(loginPeer(trusted('2001:DB8::1'), secret)).toBe(
      'client:2001:db8::1',
    );
    expect(loginPeer(trusted('::ffff:203.0.113.7'), secret)).toBe(
      'client:203.0.113.7',
    );
  });

  it.each([
    ['sin encabezado', undefined],
    ['texto', 'no-es-ip'],
    ['lista', '1.1.1.1, 2.2.2.2'],
    ['vacío', ''],
    ['repetido', ['1.1.1.1', '2.2.2.2']],
  ])('falla cerrada con dirección inválida (%s)', (_name, value) => {
    expect(loginPeer(trusted(value), secret)).toBe('proxy:unidentified');
  });

  it('ignora el encabezado sin prueba del proxy', () => {
    const forged = req('127.0.0.1', { [clientAddressHeader]: '203.0.113.7' });
    expect(loginPeer(forged, secret)).toBe('127.0.0.1');
  });

  it('ignora el encabezado con una prueba incorrecta', () => {
    const wrong = req('127.0.0.1', {
      'x-trasu-proxy-proof': randomBytes(32).toString('base64url'),
      [clientAddressHeader]: '203.0.113.7',
    });
    expect(loginPeer(wrong, secret)).toBe('127.0.0.1');
  });

  it('ignora la prueba si la conexión no viene de loopback', () => {
    const remote = req('198.51.100.20', {
      'x-trasu-proxy-proof': secret,
      [clientAddressHeader]: '203.0.113.7',
    });
    expect(loginPeer(remote, secret)).toBe('198.51.100.20');
  });

  it('sin secreto configurado usa siempre la conexión directa', () => {
    expect(loginPeer(trusted('203.0.113.7'), '')).toBe('127.0.0.1');
  });

  it('una IP cliente no colisiona con una conexión directa', () => {
    expect(loginPeer(trusted('127.0.0.1'), secret)).not.toBe(
      loginPeer(req('127.0.0.1'), secret),
    );
  });
});
