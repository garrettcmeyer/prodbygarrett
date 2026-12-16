/**
 * Hands the music edit page a whole song, to draw and to listen to while its
 * cut is chosen. Whole songs are kept outside public/, and this is the only
 * way to one. Like the routes beside it, it only exists in development: a
 * production build is left with the 404.
 */

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  if (process.env.NODE_ENV === 'development') {
    const { handleMaster } = await import('@/lib/musicEditor/http');
    return handleMaster(request);
  }
  return new Response('Not found', { status: 404 });
}
