/**
 * Takes one uploaded song or cover for the music edit page. Like the route
 * beside it, this only exists in development: a production build is left with
 * the 404.
 */

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  if (process.env.NODE_ENV === 'development') {
    const { handleUpload } = await import('@/lib/musicEditor/http');
    return handleUpload(request);
  }
  return new Response('Not found', { status: 404 });
}
