import type { Metadata } from 'next';
import { FaDownload } from 'react-icons/fa';

const FILE_URL = '/downloads/poptropica.mp3';
const FILE_NAME = 'Poptropica - prodbygarrett.mp3';

// Unlisted page: not linked from the nav, and search engines are told to skip it.
export const metadata: Metadata = {
  title: 'Poptropica | prodbygarrett',
  description: 'Download the audio from the TikTok.',
  robots: { index: false, follow: false },
};

export default function PoptropicaDownloadPage() {
  return (
    <div className="pt-16 min-h-screen bg-gray-100">
      <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
        <div className="max-w-xl mx-auto">
          <h1 className="text-4xl sm:text-5xl font-bold text-gray-900 mb-4 text-center">
            Poptropica
          </h1>
          <p className="text-lg text-gray-600 mb-10 text-center">
            The audio from the TikTok, produced by Garrett Meyer
          </p>

          <div className="bg-white rounded-lg shadow-lg p-8 sm:p-10 space-y-8">
            <audio controls preload="metadata" src={FILE_URL} className="w-full">
              Your browser does not support audio playback.
            </audio>

            <a
              href={FILE_URL}
              download={FILE_NAME}
              className="flex items-center justify-center space-x-3 w-full px-6 py-4 bg-gray-900 hover:bg-gray-700 text-white text-lg font-semibold rounded-lg transition-colors"
            >
              <FaDownload />
              <span>Download MP3</span>
            </a>

            <p className="text-sm text-gray-500 text-center">MP3 · 2 MB</p>
          </div>
        </div>
      </div>
    </div>
  );
}
