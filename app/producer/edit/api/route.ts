/**
 * The music edit page's data: read it, and change it.
 *
 * Everything real sits inside the `development` branches. A production build
 * replaces process.env.NODE_ENV with "production", drops those branches along
 * with the imports inside them, and is left with a route that only answers
 * 404. Nothing that can write a file is part of the deployed site.
 */

export const dynamic = 'force-dynamic';

const notFound = () => new Response('Not found', { status: 404 });

export async function GET(request: Request): Promise<Response> {
  if (process.env.NODE_ENV === 'development') {
    const { handleRead } = await import('@/lib/musicEditor/http');
    return handleRead(request);
  }
  return notFound();
}

export async function POST(request: Request): Promise<Response> {
  if (process.env.NODE_ENV === 'development') {
    const { handleChange } = await import('@/lib/musicEditor/http');
    return handleChange(request);
  }
  return notFound();
}
