export const THAID_PROVIDER_TOKEN = 'THAID_PROVIDER';

export interface ThaiDProfile {
  subjectId: string;
  citizenId: string;
  prefix: string;
  firstName: string;
  lastName: string;
  phone?: string;
}

export interface IThaiDProvider {
  verifyAuthorizationCode(authCode: string): Promise<ThaiDProfile>;
}
