import type { Metadata } from 'next';
import { FaDownload } from 'react-icons/fa';

const FILE_URL = '/downloads/poptropica.wav';
const FILE_NAME = 'Poptropica - prodbygarrett.wav';
const TIKTOK_VIDEO_ID = '7718684188647361823';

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
          <div className="mb-10 flex justify-center">
            <span className="rounded-full bg-gray-900 px-4 py-1 text-sm font-semibold tracking-wide text-white">
              84 BPM
            </span>
          </div>

          <div className="bg-white rounded-lg shadow-lg p-8 sm:p-10 space-y-8">
            <div className="mx-auto w-full max-w-[325px] aspect-[9/16] overflow-hidden rounded-lg bg-black">
              <iframe
                src={`https://www.tiktok.com/player/v1/${TIKTOK_VIDEO_ID}?music_info=1&description=1`}
                title="Poptropica TikTok"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen; gyroscope; picture-in-picture; web-share"
                allowFullScreen
                loading="lazy"
                className="h-full w-full border-0"
              />
            </div>

            <audio controls preload="metadata" src={FILE_URL} className="w-full">
              Your browser does not support audio playback.
            </audio>

            <a
              href={FILE_URL}
              download={FILE_NAME}
              className="flex items-center justify-center space-x-3 w-full px-6 py-4 bg-gray-900 hover:bg-gray-700 text-white text-lg font-semibold rounded-lg transition-colors"
            >
              <FaDownload />
              <span>Download the full beat</span>
            </a>

            <p className="text-sm text-gray-500 text-center">WAV · 20 MB</p>
          </div>
        </div>
      </div>
    </div>
  );
}
