import { matchTotp, openTotp, sealTotp, totpAt } from './totp';

describe('BrewPoint TOTP', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

  it('matches the six-digit form of RFC 6238 SHA-1 test vectors', () => {
    expect(totpAt(secret, 1n)).toBe('287082');
    expect(totpAt(secret, 37037036n)).toBe('081804');
    expect(matchTotp(secret, '287082', 59_000)).toBe(1n);
    expect(matchTotp(secret, '287082', 90_000)).toBeNull();
  });

  it('encrypts authenticator seeds and rejects the wrong key', () => {
    const key = Buffer.alloc(32, 1);
    const sealed = sealTotp(secret, key);
    expect(sealed).not.toContain(secret);
    expect(openTotp(sealed, key)).toBe(secret);
    expect(() => openTotp(sealed, Buffer.alloc(32, 2))).toThrow();
  });
});
