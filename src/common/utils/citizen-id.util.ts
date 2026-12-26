export function maskCitizenId(citizenId: string): string {
  const digits = citizenId.replace(/\D/g, '');
  if (digits.length !== 13) {
    return 'X-XXXX-XXXXX-XX-X';
  }
  return `${digits[0]}-XXXX-XXXXX-X${digits[11]}-${digits[12]}`;
}

export function isValidThaiCitizenIdFormat(citizenId: string): boolean {
  return /^\d{13}$/.test(citizenId);
}

/**
 * Validates Thai 13-digit National ID using DOPA MOD 11 checksum algorithm.
 */
export function isValidThaiCitizenId(citizenId: string): boolean {
  if (!isValidThaiCitizenIdFormat(citizenId)) {
    return false;
  }
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += Number(citizenId[i]) * (13 - i);
  }
  const expectedCheckDigit = (11 - (sum % 11)) % 10;
  return expectedCheckDigit === Number(citizenId[12]);
}

/**
 * Computes a mathematically valid 13-digit Thai Citizen ID from 12 base digits (for Sandbox/Testing).
 */
export function generateValidThaiCitizenId(base12Digits: string): string {
  const base = base12Digits.replace(/\D/g, '').padEnd(12, '1').slice(0, 12);
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += Number(base[i]) * (13 - i);
  }
  const checkDigit = (11 - (sum % 11)) % 10;
  return `${base}${checkDigit}`;
}
