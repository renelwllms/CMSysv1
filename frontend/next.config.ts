import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';
import { PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from 'next/constants';

export default function nextConfig(phase: string): NextConfig {
  const config: NextConfig = {
    outputFileTracingRoot: path.resolve(__dirname, '..'),
  };

  if (phase === PHASE_PRODUCTION_BUILD) {
    const deploymentId = process.env.NEXT_DEPLOYMENT_ID || randomUUID();
    return { ...config, deploymentId, generateBuildId: async () => deploymentId };
  }

  if (phase === PHASE_PRODUCTION_SERVER) {
    const deploymentId = process.env.NEXT_DEPLOYMENT_ID ||
      readFileSync(path.join(__dirname, '.next', 'BUILD_ID'), 'utf8').trim();
    return { ...config, deploymentId };
  }

  return config;
}
