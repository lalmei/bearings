'use client';

import { ArrowLeft } from 'lucide-react';
import { useRouter } from 'next/navigation';

export default function FeedbackPage() {
  const router = useRouter();

  return (
    <div className="h-screen overflow-y-auto bg-gray-50">
      <div className="mx-auto w-full max-w-6xl px-8 py-8">
        <button
          type="button"
          onClick={() => router.back()}
          className="flex items-center gap-2 rounded text-gray-600 transition-colors hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          Back
        </button>
        <h1 className="mt-6 mb-8 text-2xl font-medium text-gray-900">Feedback and support</h1>
        <p className="rounded-lg border border-gray-200 bg-white p-5 text-sm text-gray-600">
          Feedback and support options are coming soon.
        </p>
      </div>
    </div>
  );
}
