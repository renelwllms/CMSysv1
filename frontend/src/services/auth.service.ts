import axios from '../lib/axios';
import { LoginCredentials, User } from '../types';

export type AuthChallenge = { type: 'verify' } | { type: 'setup'; secret: string; qrCode: string };
export type LoginResult = { user: User } | { challenge: AuthChallenge };

export const authService = {
  async login(credentials: LoginCredentials): Promise<LoginResult> {
    const { data } = await axios.post<LoginResult>('/auth/login', credentials);
    return data;
  },

  async verify(code: string, remember: boolean): Promise<{ user: User; recoveryCodes?: string[] }> {
    const { data } = await axios.post('/auth/verify', { code, remember });
    return data;
  },

  async refresh(): Promise<{ user: User | null }> {
    const { data } = await axios.post<{ user: User | null }>('/auth/refresh');
    return data;
  },

  async getProfile(): Promise<User> {
    const { data } = await axios.get<User>('/auth/profile');
    return data;
  },

  async logout() {
    await axios.post('/auth/logout');
    window.location.href = '/login';
  },
};
