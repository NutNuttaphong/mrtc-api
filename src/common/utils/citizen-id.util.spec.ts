import {
  generateValidThaiCitizenId,
  isValidThaiCitizenId,
  isValidThaiCitizenIdFormat,
  maskCitizenId,
} from './citizen-id.util';

describe('citizen-id.util', () => {
  it('masks valid 13-digit citizen ID properly for PDPA compliance', () => {
    expect(maskCitizenId('1100501234567')).toBe('1-XXXX-XXXXX-X6-7');
  });

  it('validates 13-digit format', () => {
    expect(isValidThaiCitizenIdFormat('1100501234567')).toBe(true);
    expect(isValidThaiCitizenIdFormat('12345')).toBe(false);
    expect(isValidThaiCitizenIdFormat('110050123456A')).toBe(false);
  });

  it('validates Thai National ID MOD 11 checksum accurately', () => {
    expect(isValidThaiCitizenId('1100501234567')).toBe(true);
    expect(isValidThaiCitizenId('1100501234568')).toBe(false);
    expect(isValidThaiCitizenId('0000000000000')).toBe(false);
  });

  it('generates mathematically valid MOD 11 citizen IDs for sandbox', () => {
    const generated = generateValidThaiCitizenId('110080987654');
    expect(generated).toHaveLength(13);
    expect(isValidThaiCitizenId(generated)).toBe(true);
  });
});
