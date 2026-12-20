import { NextRequest, NextResponse } from 'next/server';

export function proxy(request: NextRequest) {
  const current = process.env.NEXT_DEPLOYMENT_ID;
  const client = request.headers.get('x-deployment-id');
  if (request.method === 'GET' && current && client && client !== current) {
    // The App Router falls back to normal page navigation for a non-RSC response.
    return new NextResponse('Refresh this page to load the latest BrewPoint release.', {
      status: 409,
      headers: { 'Cache-Control': 'private, no-store', 'X-Nextjs-Deployment-Id': current },
    });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!api/|_next/|.*\\..*).*)'],
};
