import axios, { type InternalAxiosRequestConfig } from 'axios';
import { getTenantSlug } from './tenant';

const axiosInstance = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api',
  headers: {
    'Content-Type': 'application/json',
  },
  withCredentials: true,
});

let refreshRequest: Promise<boolean> | undefined;

axiosInstance.interceptors.response.use(
  response => response,
  async error => {
    const config = error.config as (InternalAxiosRequestConfig & { retriedSession?: boolean }) | undefined;
    if (error.response?.status !== 401 || !config || config.retriedSession ||
      /^\/(auth\/(login|verify|refresh|factor\/fresh)|kitchen-stations\/)/.test(config.url ?? '')) {
      return Promise.reject(error);
    }

    config.retriedSession = true;
    refreshRequest ??= axiosInstance.post('/auth/refresh')
      .then(result => Boolean(result.data.user), () => false)
      .finally(() => { refreshRequest = undefined; });
    if (await refreshRequest) return axiosInstance(config);
    if (typeof window !== 'undefined' && /^\/(dashboard|pos)(?:\/|$)/.test(window.location.pathname)) {
      window.location.href = '/login';
    }
    return Promise.reject(error);
  },
);

axiosInstance.interceptors.request.use((config) => {
  const tenant = getTenantSlug();
  if (tenant) {
    config.headers = (config.headers || {}) as any;
    (config.headers as any)['x-tenant-id'] = tenant;
  }
  return config;
});

export default axiosInstance;
