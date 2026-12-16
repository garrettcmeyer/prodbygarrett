import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';

// Named in the tab only in development, like everything else here: the
// address answers with the site's ordinary 404 once the site is built.
export const metadata: Metadata = process.env.NODE_ENV === 'development' ? { title: 'Edit music' } : {};

/**
 * The edit page for /producer. It exists only while the site runs on this
 * computer, for the same reason and by the same means as /designer/edit.
 *
 * Everything real sits inside the `development` branch. A production build
 * replaces process.env.NODE_ENV with "production" and drops the branch along
 * with the imports inside it, so the deployed site has no editor at all: this
 * address answers "not found" there.
 */
export default async function EditMusicPage() {
  if (process.env.NODE_ENV === 'development') {
    const { isLocalHost } = await import('@/lib/designEditor/local');
    // Reached through any other name, such as this machine's network address
    // from a phone, the page is not offered either.
    if (isLocalHost(headers().get('host'))) {
      const { default: Editor } = await import('@/components/music/editor/Editor');
      return (
        <div className="pt-16">
          <Editor />
        </div>
      );
    }
  }
  notFound();
}
